import * as ImagePicker from 'expo-image-picker';
import { intlLocale } from '@/lib/languages';
import { router } from 'expo-router';
import { useState } from 'react';
import { Image, ScrollView, Text, View } from 'react-native';

import { AIAnswer, AIGate, type Photo } from '@/components/ai-ui';
import { NextSteps } from '@/components/feature-ui';
import { FoundList } from '@/components/found-list';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { openLink } from '@/components/rich-text';
import { Disclosure, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { parseJSON, runAI } from '@/lib/ai';
import { cheapestFor, STORE_NAME, type Cheapest } from '@/lib/cheapest';
import type { Found } from '@/lib/extract';
import { findClassRisks, findInteractions, getLabel, type Label } from '@/lib/fda-label';
import { announce, success } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { money } from '@/lib/prices';
import { track } from '@/lib/progress';
import { medKey } from '@/lib/repo';
import { ocrAvailable, ocrImages } from '@/lib/ocr';
import { crossCheckBottles, itemBottle } from '@/lib/reader/bottles';
import { bottleAge, normalizeBottles, type Bottle } from '@/lib/snap-parse';
import { keepPhoto } from '@/lib/snap-store';
import { loadYou, saveFound } from '@/lib/you';

/**
 * Medicine cabinet sweep (Medicine promise). One or several photos of many bottles at once. The AI
 * on the phone reads every label (drug, strength, directions, Rx number, pharmacy, prescriber, fill
 * date, expiry, quantity). The person confirms in "I found these. Save?" (FoundList); medicines
 * already on their list start switched off (same generic name, lib/repo/dedupe medKey) and saving
 * folds into existing rows. Then one summary: the same medicine twice (brand and generic), expired
 * or old bottles with safe disposal, interactions (same checks as tools/interactions.tsx) and the
 * lowest real price for each (lib/cheapest.ts, the same sources as tools/cheaper.tsx).
 */
const PROMPT = `Read every pharmacy pill-bottle label in this photo. There may be several bottles.
Reply with ONLY a JSON object, no other text:
{"bottles":[{"drug": medicine name as printed, "strength": like "20 mg", "directions": the directions word for word,
 "rx_number": the Rx number, "pharmacy": pharmacy name, "prescriber": the doctor's name,
 "filled": fill date as YYYY-MM-DD, "expires": the "discard after" or expiration date as YYYY-MM-DD or MM/YYYY,
 "quantity": number of pills, "text": every word on that label, line by line}]}
Use null for anything you cannot read. Do not guess a name you cannot read. Leave out bottles with no readable name.`;

/** check: the label's text says something else ("" = the AI's bottle isn't in the text the phone read). */
type Item = Bottle & { key: string; already: boolean; check?: string };
type Dup = { generic: string; names: string[] };
type Ix = { a: string; b: string; text: string; serious: boolean };
type Summary = { dups: Dup[]; old: { b: Item; why: 'expired' | 'old' }[]; ix: Ix[] | null; prices: Record<string, Cheapest | null | undefined> };

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 10);
};

async function pickMany(): Promise<Photo[]> {
  const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 6, quality: 0.5, base64: true, exif: false });
  return r.canceled ? [] : r.assets.map((a) => ({ uri: a.uri, base64: a.base64 ?? undefined }));
}
async function shoot(): Promise<Photo | null> {
  const p = await ImagePicker.requestCameraPermissionsAsync();
  if (!p.granted) return null;
  const r = await ImagePicker.launchCameraAsync({ mediaTypes: ['images'], quality: 0.5, base64: true, exif: false });
  const a = r.canceled ? null : r.assets[0];
  return a ? { uri: a.uri, base64: a.base64 ?? undefined } : null;
}

export default function Cabinet() {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const { active } = usePeople();
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState('');
  const [items, setItems] = useState<Item[] | null>(null);
  const [found, setFound] = useState<Found[]>([]);
  const [err, setErr] = useState('');
  const [saved, setSaved] = useState<number | null>(null);
  const [sum, setSum] = useState<Summary | null>(null);

  const add = (ps: Photo[]) => {
    if (!ps.length) return;
    setPhotos((cur) => [...cur, ...ps].slice(0, 8));
    setItems(null);
    setSaved(null);
    setSum(null);
  };

  const read = async () => {
    setBusy(true);
    setErr('');
    setItems(null);
    const all: (Bottle & { check?: string })[] = [];
    const ocrOk = ocrAvailable();
    for (let i = 0; i < photos.length; i++) {
      setProgress(t('cabinet.reading', { n: i + 1, total: photos.length }));
      let read: Bottle[] = [];
      try {
        const out = await runAI([{ type: 'image', path: photos[i].uri, base64: photos[i].base64 }, { type: 'text', text: PROMPT }]);
        read = normalizeBottles(parseJSON(out));
      } catch {
        // One unreadable photo shouldn't stop the rest (the label rules below may still read it).
      }
      // Second reader: the phone's own text recognition of the same photo, read by the label rules
      // (reader/bottles.ts). A value the two read differently keeps the label's and is marked; a bottle
      // the AI named that isn't in that text is kept, marked to check against the label.
      const text = ocrOk ? await ocrImages([photos[i].uri]).catch(() => null) : null;
      if (text && text.trim().length >= 20) {
        const c = crossCheckBottles(text, read);
        all.push(...c.bottles.map((b) => ({ ...b, ...(b.status === 'review' && b.ai ? { check: Object.values(b.ai).join(' ') } : {}) })));
        all.push(...c.result.dropped.map((d) => ({ ...itemBottle(d.item), check: '' })));
      } else all.push(...read);
    }
    setProgress('');
    // The same bottle in two photos: same medicine, strength and Rx number.
    const seen = new Set<string>();
    const unique = all.filter((b) => {
      const k = `${medKey(b.drug)}|${b.strength ?? ''}|${b.rxNumber ?? ''}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    const you = await loadYou(active).catch(() => null);
    const mine = new Set((you?.meds ?? []).filter((r) => !r.stoppedOn).map((r) => medKey(r.title)));
    const list: Item[] = unique.map((b, i) => ({ drug: b.drug, strength: b.strength, directions: b.directions, rxNumber: b.rxNumber, pharmacy: b.pharmacy, prescriber: b.prescriber, filled: b.filled, expires: b.expires, quantity: b.quantity, check: b.check, key: `b${i}`, already: mine.has(medKey(b.drug)) }));
    setItems(list);
    setFound(
      list.map((b) => ({
        key: b.key,
        type: 'medication',
        name: b.drug,
        detail: b.strength,
        how: [b.directions, b.already ? t('cabinet.already') : ''].filter(Boolean).join(' · ') || undefined,
        on: !b.already,
        ...(b.check != null ? { check: b.check } : {}),
      })),
    );
    setBusy(false);
    if (!list.length) setErr(t('cabinet.noneFound'));
    else {
      success();
      announce(t('cabinet.foundN', { n: list.length }));
    }
  };

  const save = async () => {
    if (!items) return;
    setBusy(true);
    const label = t('cabinet.sourceLabel', { date: new Date().toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric' }) });
    const n = await saveFound(active, found, { source: 'photo', ref: 'cabinet', label, insurance: (x) => x ?? '' }).catch(() => 0);
    // Keep the photos with the medicines (You → Documents and photos). Not sensitive: pill labels.
    const names = items.map((b) => b.drug).join(', ');
    for (const p of photos) await keepPhoto(active, p.uri, 'pill_bottle', names.slice(0, 180), false, 'cabinet').catch(() => null);
    track('snap');
    setSaved(n);
    success();
    announce(t('cabinet.savedN', { n }));
    setBusy(false);
    summarize(items, found);
  };

  /** The one summary: duplicates, old bottles, interactions and prices. */
  const summarize = async (list: Item[], f: Found[]) => {
    const kept = list.filter((b) => b.already || f.find((x) => x.key === b.key)?.on);
    const you = await loadYou(active).catch(() => null);
    const current = (you?.meds ?? []).filter((r) => !r.stoppedOn).map((r) => r.title);
    // Duplicates: different names for one generic medicine (brand and generic), or two bottles of the same.
    const groups = new Map<string, Set<string>>();
    const bottlesPer = new Map<string, number>();
    for (const b of kept) {
      const k = medKey(b.drug);
      if (!k) continue;
      groups.set(k, (groups.get(k) ?? new Set()).add(b.drug.toLowerCase()));
      bottlesPer.set(k, (bottlesPer.get(k) ?? 0) + 1);
    }
    for (const m of current) {
      const k = medKey(m);
      if (groups.has(k)) groups.get(k)!.add(m.split(/\s\d/)[0].toLowerCase().trim());
    }
    const dups: Dup[] = [...groups.entries()]
      .filter(([k, names]) => names.size > 1 || (bottlesPer.get(k) ?? 0) > 1)
      .map(([k, names]) => ({ generic: k, names: [...names].map((n) => n.replace(/\b\w/g, (x) => x.toUpperCase())) }));
    const day = today();
    const old = kept.map((b) => ({ b, why: bottleAge(b, day) })).filter((x): x is { b: Item; why: 'expired' | 'old' } => !!x.why);
    const keys = [...new Set(kept.map((b) => medKey(b.drug)).filter(Boolean))];
    setSum({ dups, old, ix: null, prices: Object.fromEntries(keys.map((k) => [k, undefined])) });

    // Interactions: the bottles plus the medicines already on the list (FDA labels need the internet).
    const names = [...new Set([...kept.map((b) => b.drug), ...current])].slice(0, 12);
    Promise.all(names.map((n) => getLabel(n).catch(() => null)))
      .then((ls) => {
        const labels = ls.filter((l): l is Label => !!l);
        const risks = findClassRisks(names.map((n, i) => ({ name: n, ingredient: ls[i]?.ingredient ?? medKey(n) })));
        const hits = findInteractions(labels).filter((h) => !risks.some((r) => (r.a === h.a && r.b === h.b) || (r.a === h.b && r.b === h.a)));
        const ix: Ix[] = [...risks.map((r) => ({ a: r.a, b: r.b, text: t(`medicine.pair_${r.id}` as MessageKey), serious: true })), ...hits.map((h) => ({ a: h.a, b: h.b, text: `“${h.quote}”`, serious: h.serious }))];
        setSum((s) => (s ? { ...s, ix } : s));
      })
      .catch(() => setSum((s) => (s ? { ...s, ix: [] } : s)));

    // Prices, one medicine at a time (the free public APIs prefer it).
    for (const k of keys) {
      const b = kept.find((x) => medKey(x.drug) === k)!;
      const p = await cheapestFor(b.drug, b.strength, 30).catch(() => null);
      setSum((s) => (s ? { ...s, prices: { ...s.prices, [k]: p } } : s));
    }
  };

  const reset = () => {
    setPhotos([]);
    setItems(null);
    setFound([]);
    setSaved(null);
    setSum(null);
    setErr('');
  };

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('cabinet.title')}
        </Text>
        <Muted style={{ fontSize: 16 }}>{t('cabinet.intro')}</Muted>
      </FadeIn>
      <AIGate>
        {saved == null ? (
          <>
            <Muted>{t('cabinet.tip')}</Muted>
            <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
              <GlassButton testID="cabinet-camera" title={photos.length ? t('cabinet.addPhoto') : t('cabinet.takePhoto')} icon="camera.fill" onPress={async () => {
                  const p = await shoot();
                  if (p) add([p]);
                }}
              />
              <GlassButton testID="cabinet-library" title={t('cabinet.choose')} icon="photo.on.rectangle" variant="glass" onPress={async () => add(await pickMany())} />
            </View>
            {photos.length ? (
              <ScrollView horizontal contentContainerStyle={{ gap: 8 }} accessibilityLabel={t('cabinet.photosA11y', { n: photos.length })}>
                {photos.map((p, i) => (
                  <Image key={p.uri + i} source={{ uri: p.uri }} accessibilityIgnoresInvertColors style={{ width: 96, height: 96, borderRadius: Radius.md }} />
                ))}
              </ScrollView>
            ) : null}
            {photos.length && !items ? <GlassButton testID="cabinet-read" title={t('cabinet.read', { n: photos.length })} icon="text.viewfinder" size="lg" loading={busy} disabled={busy} onPress={read} /> : null}
            {busy && progress ? <AIAnswer text={progress} busy /> : null}
            {err ? <Text style={{ color: c.danger, fontSize: 15 }}>{err}</Text> : null}

            {items?.length ? (
              <GlassCard gap={10} testID="cabinet-found">
                <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
                  {t('cabinet.foundTitle', { n: items.length })}
                </Text>
                <Muted>{t('cabinet.foundIntro')}</Muted>
                <FoundList items={found} onChange={setFound} />
                <Disclosure title={t('cabinet.details')}>
                  <View style={{ gap: 10 }}>
                    {items.map((b) => (
                      <View key={b.key} style={{ gap: 2 }}>
                        <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{[b.drug, b.strength].filter(Boolean).join(' ')}</Text>
                        {(
                          [
                            ['cabinet.fRx', b.rxNumber],
                            ['cabinet.fPharmacy', b.pharmacy],
                            ['cabinet.fPrescriber', b.prescriber],
                            ['cabinet.fFilled', b.filled],
                            ['cabinet.fExpires', b.expires],
                            ['cabinet.fQty', b.quantity != null ? String(b.quantity) : undefined],
                          ] as [MessageKey, string | undefined][]
                        )
                          .filter(([, v]) => v)
                          .map(([k, v]) => (
                            <Text key={k} style={{ color: c.textSecondary, fontSize: 14.5 }}>
                              {t(k)}: {v}
                            </Text>
                          ))}
                      </View>
                    ))}
                  </View>
                </Disclosure>
                <GlassButton testID="cabinet-save" title={t('cabinet.save', { n: found.filter((f) => f.on).length })} size="lg" loading={busy} disabled={busy} onPress={save} />
              </GlassCard>
            ) : null}
          </>
        ) : null}

        {saved != null && sum ? <SummaryView sum={sum} saved={saved} onAgain={reset} /> : null}
      </AIGate>
      <NextSteps id="cabinet" />
    </Screen>
  );
}

function SummaryView({ sum, saved, onAgain }: { sum: Summary; saved: number; onAgain: () => void }) {
  const c = useTheme();
  const t = useT();
  const keys = Object.keys(sum.prices);
  return (
    <View style={{ gap: 12 }} testID="cabinet-summary">
      <GlassCard tint="primary" gap={6}>
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
          {t('cabinet.sumTitle')}
        </Text>
        <Muted>{t('cabinet.savedN', { n: saved })}</Muted>
      </GlassCard>

      <GlassCard gap={8}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('cabinet.dupTitle')}
        </Text>
        {sum.dups.length ? (
          sum.dups.map((d) => (
            <Text key={d.generic} style={{ color: c.danger, fontSize: 16, lineHeight: 23, fontWeight: '600' }}>
              {d.names.length > 1 ? t('cabinet.dupNames', { names: d.names.join(' + '), generic: d.generic }) : t('cabinet.dupTwice', { name: d.names[0] })}
            </Text>
          ))
        ) : (
          <Muted>{t('cabinet.dupNone')}</Muted>
        )}
        {sum.dups.length ? <Muted>{t('cabinet.dupAsk')}</Muted> : null}
      </GlassCard>

      <GlassCard gap={8}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('cabinet.oldTitle')}
        </Text>
        {sum.old.length ? (
          <>
            {sum.old.map(({ b, why }) => (
              <Text key={b.key} style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>
                • {why === 'expired' ? t('cabinet.expired', { name: b.drug, date: b.expires ?? '' }) : t('cabinet.oldBottle', { name: b.drug, date: b.filled ?? '' })}
              </Text>
            ))}
            <Text style={{ color: c.text, fontSize: 15.5, lineHeight: 22, fontWeight: '700' }}>{t('cabinet.disposeTitle')}</Text>
            {(['cabinet.dispose1', 'cabinet.dispose2', 'cabinet.dispose3', 'cabinet.dispose4'] as const).map((k) => (
              <Text key={k} style={{ color: c.text, fontSize: 15.5, lineHeight: 22 }}>
                • {t(k)}
              </Text>
            ))}
            <GlassButton title={t('cabinet.findTakeBack')} icon="arrow.up.right.square" variant="glass" onPress={() => openLink('https://www.dea.gov/everyday-takeback-day')} />
          </>
        ) : (
          <Muted>{t('cabinet.oldNone')}</Muted>
        )}
      </GlassCard>

      <GlassCard gap={8}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('cabinet.ixTitle')}
        </Text>
        {sum.ix == null ? (
          <Muted>{t('cabinet.ixChecking')}</Muted>
        ) : sum.ix.length ? (
          sum.ix.slice(0, 6).map((x) => (
            <View key={x.a + x.b} style={{ gap: 2 }}>
              <Text style={{ color: x.serious ? c.danger : c.text, fontSize: 16, fontWeight: '700' }}>
                {x.a} + {x.b}
              </Text>
              <Muted>{x.text}</Muted>
            </View>
          ))
        ) : (
          <Muted>{t('cabinet.ixNone')}</Muted>
        )}
        <Muted style={{ fontSize: 13 }}>{t('cabinet.ixNote')}</Muted>
        <GlassButton title={t('cabinet.ixOpen')} variant="glass" onPress={() => router.push('/tools/interactions' as never)} />
      </GlassCard>

      <GlassCard gap={8}>
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('cabinet.priceTitle')}
        </Text>
        {keys.map((k) => {
          const p = sum.prices[k];
          const line =
            p === undefined
              ? t('cabinet.priceChecking')
              : p?.best
                ? t('cabinet.priceBest', { price: money(p.best.price), where: p.best.where === 'costplus' ? 'Cost Plus Drugs' : STORE_NAME, qty: p.qty })
                : t('cabinet.priceNone');
          return (
            <View key={k} accessible accessibilityLabel={`${k}. ${line}`} style={{ gap: 4, paddingVertical: 6, borderTopWidth: 0.5, borderTopColor: c.line }}>
              <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{k.replace(/\b\w/g, (x) => x.toUpperCase())}</Text>
              <Text style={{ color: p?.best ? c.good : c.textSecondary, fontSize: 16, fontWeight: p?.best ? '800' : '400' }}>{line}</Text>
              {p !== undefined ? (
                <Text accessibilityRole="link" onPress={() => router.push({ pathname: '/tools/cheaper', params: { q: k } } as never)} style={{ color: c.link, fontSize: 15, fontWeight: '600', paddingVertical: 6 }}>
                  {t('cabinet.priceCompare')} ›
                </Text>
              ) : null}
            </View>
          );
        })}
        <Muted style={{ fontSize: 13 }}>{t('cabinet.priceNote')}</Muted>
      </GlassCard>

      <GlassButton title={t('cabinet.again')} variant="glass" onPress={onAgain} />
    </View>
  );
}
