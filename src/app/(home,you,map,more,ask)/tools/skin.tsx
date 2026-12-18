import { File } from 'expo-file-system';
import { intlLocale } from '@/lib/languages';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Image, Linking, Pressable, ScrollView, Text, View } from 'react-native';

import type { Photo } from '@/components/ai-ui';
import { TelehealthOptions } from '@/components/doctor-ui';
import { NextSteps } from '@/components/feature-ui';
import { FadeIn, GlassButton, GlassCard } from '@/components/glass';
import { DepthCamera, SizeMeasure, TrendBars, useDepthCaps } from '@/components/depth-ui';
import { SnapCamera } from '@/components/snap-camera';
import { Field, Label } from '@/components/tool-ui';
import { Chip, Muted, Screen } from '@/components/ui';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';
import { aiReady, aiState, parseJSON, runAI, usingCloud } from '@/lib/ai';
import { isSensitiveName } from '@/lib/sensitive';
import { hideSensitiveFor } from '@/lib/sensitive-cloud';
import { costText, isNight } from '@/lib/care-costs';
import { cloudAllows } from '@/lib/consent';
import { announce, success, tick } from '@/lib/haptics';
import { useLang } from '@/lib/i18n';
import { usePeople } from '@/lib/people';
import { loadForm } from '@/lib/profile';
import { track } from '@/lib/progress';
import { addReminder, askPermission, supported as remindersSupported } from '@/lib/reminders';
import { compareWords, nextRetake, normalizeCompare, RETAKE_DAYS, skinAdvice, SPOT_KINDS, type Compare, type PhotoCheck, type SkinAdvice, type SpotContext, type SpotKind } from '@/lib/skin-rules';
import { areaChangePct, type WoundSize } from '@/lib/depth-math';
import type { DepthPhoto, DepthViewRef } from '../../../../modules/depth-sense';
import { keepPhoto, photoFor, putSnap, removeSnap, useSnaps, type SnapItem, nowMs } from '@/lib/snap-store';

/**
 * Skin and wound timeline (Doctor promise). NEEDS CLINICIAN REVIEW: the triggers and retake
 * intervals in lib/skin-rules.ts, and every line of advice in i18n/skin.ts.
 *
 * Several tracked spots, each with a name, body area and side. A new photo shows the last one
 * see-through on top, so the framing lines up, with a coin-for-size tip. The AI compares the last
 * two photos in fixed descriptive words only ("looks larger", "more red", "edges less clear",
 * "healing: smaller") and never names a condition. A strip of dated thumbnails, reminders to retake
 * (every 3 days for a wound or rash, monthly for a mole), "Show a doctor soon" (a video visit with a
 * skin doctor, with the price) and urgent-care or 911 wording for red flags.
 *
 * Photos are sensitive: kept only on this phone (documents, flagged sensitive). Comparing them with a
 * person's own cloud AI key needs their "health history" switch; otherwise the AI on the phone does it.
 */
type Area = 'face' | 'scalp' | 'neck' | 'chest' | 'belly' | 'back' | 'arm' | 'hand' | 'leg' | 'foot' | 'other';
const AREAS: Area[] = ['face', 'scalp', 'neck', 'chest', 'belly', 'back', 'arm', 'hand', 'leg', 'foot', 'other'];
type Side = 'left' | 'right' | 'middle' | 'both';
const SIDES: Side[] = ['left', 'right', 'middle', 'both'];

type Spot = { name: string; area: Area; side: Side; kind: SpotKind };
type SkinPhoto = {
  at: number;
  docId: string | null;
  uri: string;
  compare?: Compare | null;
  bled?: boolean;
  fever?: boolean;
  streaks?: boolean;
  spreading?: boolean;
  pus?: boolean;
  painWorse?: boolean;
  bite?: boolean;
  compareSkipped?: 'off' | 'cloud' | 'private' | 'failed';
  /** Measured size (depth sensor, or a coin for scale). Also saved as a 'Wound size' vital, linked to the spot. */
  size?: WoundSize | null;
};

const DAY = 86_400_000;
const ANSWERS = ['bled', 'spreading', 'fever', 'streaks', 'pus', 'painWorse', 'bite'] as const;
const NO_ANSWERS = { bled: false, spreading: false, fever: false, streaks: false, pus: false, painWorse: false, bite: false };
type Answer = (typeof ANSWERS)[number];

const PROMPT = (days: number) => `Two photos of the same spot of skin. The FIRST photo is older. The SECOND photo is newer, taken ${days} day(s) later. A coin may be in both photos to show size.
Compare only what you can see in the SECOND photo against the FIRST.
Judge color against the person's own skin nearby. On brown or black skin, redness can look purple, gray or darker brown instead of red: if the irritated area got stronger that way, use "more_red"; if it faded, "less_red".
Reply with JSON only, no other words:
{"size":"larger|smaller|same|unclear","color":"more_red|less_red|darker|lighter|changed|same|unclear","edges":"less_clear|clearer|same|unclear","shape":"changed|same|unclear"}
Never name a condition or disease. If the angle, light or distance is too different to compare, use "unclear".`;

const fmtDate = (at: number, lang: string) => new Date(at).toLocaleDateString(intlLocale(lang), { month: 'short', day: 'numeric' });

export default function SkinTimeline() {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const spots = useSnaps<Spot>(active, 'skin_spot');
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const spot = spots?.find((s) => s.id === open) ?? null;

  return (
    <Screen noTopInset>
      <FadeIn index={0} style={{ gap: 6 }}>
        <Text accessibilityRole="header" style={[Type.title1, { color: c.text }]}>
          {t('skin.title')}
        </Text>
        <Muted style={{ fontSize: 16 }}>{t('skin.intro')}</Muted>
        <Muted style={{ fontSize: 14 }}>{t('skin.privacy')}</Muted>
      </FadeIn>

      {spot ? (
        <SpotView spot={spot} onBack={() => setOpen(null)} />
      ) : adding ? (
        <NewSpot
          onDone={(id) => {
            setAdding(false);
            if (id) setOpen(id);
          }}
        />
      ) : (
        <>
          {spots?.length ? (
            <View style={{ gap: 10 }}>
              {spots.map((s) => (
                <SpotRow key={s.id} spot={s} onPress={() => setOpen(s.id)} />
              ))}
            </View>
          ) : spots ? (
            <GlassCard>
              <Muted>{t('skin.empty')}</Muted>
            </GlassCard>
          ) : null}
          <GlassButton testID="skin-new" title={t('skin.newSpot')} icon="plus.circle.fill" size="lg" onPress={() => setAdding(true)} />
        </>
      )}
      <Muted style={{ fontSize: 13 }}>{t('skin.notDiagnosis')}</Muted>
      <NextSteps id="skin" />
    </Screen>
  );
}

function usePhotos(spot: SnapItem<Spot>) {
  const list = useSnaps<SkinPhoto>(spot.personId, 'skin_photo', spot.id);
  const sorted = list ? [...list].sort((a, b) => a.data.at - b.data.at) : null;
  return sorted;
}

const checksOf = (ps: SnapItem<SkinPhoto>[]): PhotoCheck[] =>
  ps.map((p) => ({ at: p.data.at, compare: p.data.compare, bled: p.data.bled, fever: p.data.fever, streaks: p.data.streaks, spreading: p.data.spreading, pus: p.data.pus, painWorse: p.data.painWorse, bite: p.data.bite }));

/** Diabetes on this person's health form (a foot wound then means "Get care today"). */
function useDiabetes(personId: string): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    let live = true;
    loadForm(personId)
      .then((f) => live && setOn(!!f?.on.includes('c_sugar')))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [personId]);
  return on;
}
const ctxOf = (spot: SnapItem<Spot>, diabetes: boolean): SpotContext => ({ foot: spot.data.area === 'foot', diabetes });

function SpotRow({ spot, onPress }: { spot: SnapItem<Spot>; onPress: () => void }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ps = usePhotos(spot);
  const last = ps?.at(-1);
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    if (last) photoFor(last.data.docId, last.data.uri).then(setThumb);
  }, [last]);
  const diabetes = useDiabetes(spot.personId);
  const advice = ps ? skinAdvice(spot.data.kind, checksOf(ps), undefined, ctxOf(spot, diabetes)) : null;
  const due = last ? nextRetake(spot.data.kind, last.data.at) : null;
  const where = placeText(spot.data, t);
  const status = advice ? t(`skin.lvl_${advice.level}` as MessageKey) : '';
  const dueText = due ? (due <= nowMs() ? t('skin.dueNow') : t('skin.dueOn', { date: fmtDate(due, lang) })) : t('skin.noPhotos');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${spot.data.name}, ${where}. ${status}. ${dueText}`}
      onPress={onPress}
      style={({ pressed }) => ({ flexDirection: 'row', gap: 12, alignItems: 'center', padding: 12, borderRadius: Radius.card, backgroundColor: c.glassFillOpaque, opacity: pressed ? 0.8 : 1 })}>
      {thumb ? <Image source={{ uri: thumb }} accessibilityIgnoresInvertColors style={{ width: 64, height: 64, borderRadius: Radius.md }} /> : <View style={{ width: 64, height: 64, borderRadius: Radius.md, backgroundColor: c.backgroundElement }} />}
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[Type.headline, { color: c.text }]}>{spot.data.name}</Text>
        <Text style={{ color: c.textSecondary, fontSize: 14 }}>{where}</Text>
        {advice && advice.level !== 'watch' ? <Text style={{ color: advice.level === 'healing' ? c.good : c.danger, fontSize: 14, fontWeight: '700' }}>{status}</Text> : null}
        <Text style={{ color: c.textSecondary, fontSize: 14 }}>{dueText}</Text>
      </View>
      <Text accessible={false} style={{ color: c.textSecondary, fontSize: 22 }}>
        ›
      </Text>
    </Pressable>
  );
}

function placeText(s: Spot, t: ReturnType<typeof useT>) {
  return `${t(`skin.k_${s.kind}` as MessageKey)} · ${t(`skin.a_${s.area}` as MessageKey)}${s.side === 'middle' || s.area === 'other' ? '' : `, ${t(`skin.s_${s.side}` as MessageKey)}`}`;
}

function NewSpot({ onDone }: { onDone: (id: string | null) => void }) {
  const c = useTheme();
  const t = useT();
  const { active } = usePeople();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<SpotKind>('wound');
  const [area, setArea] = useState<Area>('arm');
  const [side, setSide] = useState<Side>('left');
  const save = async () => {
    const it = await putSnap<Spot>(active, 'skin_spot', { name: name.trim() || t(`skin.k_${kind}` as MessageKey), kind, area, side });
    success();
    onDone(it.id);
  };
  return (
    <GlassCard gap={12} testID="skin-new-form">
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('skin.newSpot')}
      </Text>
      <View style={{ gap: 6 }}>
        <Label>{t('skin.nameLabel')}</Label>
        <Field testID="skin-name" value={name} onChangeText={setName} placeholder={t('skin.namePlaceholder')} accessibilityLabel={t('skin.nameLabel')} />
      </View>
      <Label>{t('skin.kindLabel')}</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {SPOT_KINDS.map((k) => (
          <Chip key={k} label={t(`skin.k_${k}` as MessageKey)} selected={kind === k} onPress={() => setKind(k)} />
        ))}
      </View>
      <Muted>{t('skin.retakeEvery', { n: RETAKE_DAYS[kind] })}</Muted>
      <Label>{t('skin.areaLabel')}</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {AREAS.map((a) => (
          <Chip key={a} label={t(`skin.a_${a}` as MessageKey)} selected={area === a} onPress={() => setArea(a)} />
        ))}
      </View>
      <Label>{t('skin.sideLabel')}</Label>
      <View accessibilityRole="radiogroup" style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {SIDES.map((s) => (
          <Chip key={s} label={t(`skin.s_${s}` as MessageKey)} selected={side === s} onPress={() => setSide(s)} />
        ))}
      </View>
      <GlassButton testID="skin-new-save" title={t('skin.saveSpot')} size="lg" onPress={save} />
      <GlassButton title={t('skin.cancel')} variant="glass" onPress={() => onDone(null)} />
    </GlassCard>
  );
}

function SpotView({ spot, onBack }: { spot: SnapItem<Spot>; onBack: () => void }) {
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const ps = usePhotos(spot);
  const [uris, setUris] = useState<Record<string, string>>({});
  const [taking, setTaking] = useState(false);
  const [pending, setPending] = useState<Photo | null>(null);
  const [answers, setAnswers] = useState<Record<Answer, boolean>>(NO_ANSWERS);
  const diabetes = useDiabetes(spot.personId);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState('');
  const [tele, setTele] = useState(false);
  const caps = useDepthCaps();
  const [useDepth, setUseDepth] = useState(caps.depth);
  const depthRef = useRef<DepthViewRef>(null);
  const [depthPhoto, setDepthPhoto] = useState<DepthPhoto | null>(null);
  const [sizing, setSizing] = useState(false);
  const [size, setSize] = useState<WoundSize | null>(null);

  useEffect(() => {
    if (!ps) return;
    Promise.all(ps.map(async (p) => [p.id, await photoFor(p.data.docId, p.data.uri)] as const)).then((xs) => setUris(Object.fromEntries(xs)));
  }, [ps]);

  const last = ps?.at(-1) ?? null;
  const advice: SkinAdvice = ps ? skinAdvice(spot.data.kind, checksOf(ps), undefined, ctxOf(spot, diabetes)) : { level: 'watch', reasons: [] };
  const due = last ? nextRetake(spot.data.kind, last.data.at) : null;

  const savePhoto = async () => {
    if (!pending) return;
    setBusy(true);
    setMsg('');
    const kept = await keepPhoto(spot.personId, pending.uri, 'other', spot.data.name, true, 'skin');
    let compare: Compare | null = null;
    let skipped: SkinPhoto['compareSkipped'];
    if (last) {
      const s = aiState();
      // One consent rule for photos sent to a cloud AI: the person's yes to sending health details.
      const sensitiveToCloud = usingCloud(s) && !cloudAllows('health');
      // A spot named for a private condition (herpes, an STD…) is compared only on the phone while sensitive
      // results are kept from the cloud AI (sensitive-cloud.ts): with Gemma if it is ready, else not at all.
      const privateSpot = hideSensitiveFor(usingCloud(s)) && isSensitiveName(spot.data.name);
      const onPhone = privateSpot && s.status === 'ready';
      if (!aiReady(s)) skipped = 'off';
      else if (sensitiveToCloud && !onPhone) skipped = privateSpot ? 'private' : 'cloud';
      else if (privateSpot && !onPhone) skipped = 'private';
      else {
        try {
          setMsg(t('skin.comparing'));
          const prevUri = uris[last.id] ?? last.data.uri;
          const prevB64 = usingCloud(s) && !onPhone ? await new File(prevUri).base64().catch(() => undefined) : undefined;
          const days = Math.max(1, Math.round((nowMs() - last.data.at) / DAY));
          const out = await runAI([
            { type: 'image', path: prevUri, base64: prevB64 },
            { type: 'image', path: kept.uri, base64: pending.base64 },
            { type: 'text', text: PROMPT(days) },
          ], undefined, undefined, undefined, onPhone ? { device: true } : { photos: 'scene' });
          compare = normalizeCompare(parseJSON(out));
          if (!compare) skipped = 'failed';
        } catch {
          skipped = 'failed';
        }
      }
    }
    await putSnap<SkinPhoto>(spot.personId, 'skin_photo', { at: nowMs(), docId: kept.docId, uri: kept.uri, compare, compareSkipped: skipped, size, ...answers }, { parentId: spot.id });
    track('journal');
    success();
    setPending(null);
    setTaking(false);
    setAnswers(NO_ANSWERS);
    setDepthPhoto(null);
    setSize(null);
    setSizing(false);
    setBusy(false);
    setMsg(skipped ? t(`skin.skip_${skipped}` as MessageKey) : '');
    announce(t('skin.saved'));
  };

  const remind = async () => {
    if (!due) return;
    if (!remindersSupported || !(await askPermission())) return setMsg(t('skin.remindOff'));
    const d = new Date(Math.max(due, nowMs() + 3_600_000));
    d.setHours(10, 0, 0, 0);
    // Neutral words: the lock screen never says what the spot is.
    await addReminder({ title: t('skin.remindTitle'), repeat: 'once', hour: 10, minute: 0, date: d.getTime() });
    tick();
    setMsg(t('skin.remindSet', { date: fmtDate(d.getTime(), lang) }));
    announce(t('skin.remindSet', { date: fmtDate(d.getTime(), lang) }));
  };

  const del = () =>
    Alert.alert(t('skin.deleteTitle', { name: spot.data.name }), t('skin.deleteBody'), [
      { text: t('skin.cancel'), style: 'cancel' },
      {
        text: t('skin.delete'),
        style: 'destructive',
        onPress: async () => {
          await removeSnap(spot.id, (ps ?? []).map((p) => p.data.docId).filter((x): x is string => !!x));
          onBack();
        },
      },
    ]);

  const latestWords = compareWords(last?.data.compare, spot.data.kind).map((k) => t(`skin.${k}` as MessageKey));

  return (
    <View style={{ gap: 12 }}>
      <GlassButton title={t('skin.allSpots')} icon="chevron.left" variant="glass" onPress={onBack} />
      <View style={{ gap: 2 }}>
        <Text accessibilityRole="header" style={[Type.title2, { color: c.text }]}>
          {spot.data.name}
        </Text>
        <Muted>{placeText(spot.data, t)}</Muted>
      </View>

      <AdviceCard advice={advice} kind={spot.data.kind} tele={tele} setTele={setTele} />

      {ps?.length ? (
        <View style={{ gap: 6 }}>
          <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
            {t('skin.timeline')}
          </Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ gap: 10, paddingVertical: 4 }}>
            {ps.map((p) => {
              const words = compareWords(p.data.compare, spot.data.kind).map((k) => t(`skin.${k}` as MessageKey));
              const date = fmtDate(p.data.at, lang);
              return (
                <View key={p.id} accessible accessibilityLabel={t('skin.photoA11y', { date, words: words.join(', ') || t('skin.firstPhoto') })} style={{ width: 96, gap: 4 }}>
                  {uris[p.id] ? <Image source={{ uri: uris[p.id] }} accessibilityIgnoresInvertColors style={{ width: 96, height: 96, borderRadius: Radius.md }} /> : <View style={{ width: 96, height: 96, borderRadius: Radius.md, backgroundColor: c.backgroundElement }} />}
                  <Text style={{ color: c.text, fontSize: 13, fontWeight: '700' }}>{date}</Text>
                  {p.data.size ? <Text style={{ color: c.textSecondary, fontSize: 12 }}>{t('depth.areaShort', { a: p.data.size.areaMm2 })}</Text> : null}
                </View>
              );
            })}
          </ScrollView>
          <SizeTrend photos={ps} />
          {latestWords.length ? (
            <GlassCard gap={4}>
              <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: '700' }]}>{t('skin.sinceLast')}</Text>
              {latestWords.map((w) => (
                <Text key={w} style={{ color: c.text, fontSize: 17, fontWeight: '600' }}>
                  • {w}
                </Text>
              ))}
              <Muted style={{ fontSize: 13 }}>{t('skin.aiNote')}</Muted>
            </GlassCard>
          ) : null}
        </View>
      ) : (
        <Muted>{t('skin.firstTip')}</Muted>
      )}

      {due ? (
        <GlassCard gap={8}>
          <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{due <= nowMs() ? t('skin.dueNow') : t('skin.dueOn', { date: fmtDate(due, lang) })}</Text>
          <Muted>{t('skin.retakeEvery', { n: RETAKE_DAYS[spot.data.kind] })}</Muted>
          {remindersSupported ? <GlassButton title={t('skin.remindMe')} icon="bell.fill" variant="glass" onPress={remind} /> : null}
        </GlassCard>
      ) : null}

      {taking ? (
        pending ? (
          <GlassCard gap={10} testID="skin-answers">
            {sizing ? (
              <SizeMeasure
                uri={pending.uri}
                scale={depthPhoto ? { kind: 'depth', photo: depthPhoto } : { kind: 'coin' }}
                onDone={(sz) => {
                  setSize(sz);
                  setSizing(false);
                  if (sz) announce(t('depth.sizeLine', { l: sz.lengthMm, w: sz.widthMm, a: sz.areaMm2 }));
                }}
              />
            ) : (
              <>
                <Image source={{ uri: pending.uri }} accessible accessibilityLabel={t('skin.newPhotoA11y')} accessibilityIgnoresInvertColors style={{ width: '100%', height: 220, borderRadius: Radius.md }} />
                {size ? (
                  <Text style={{ color: c.text, fontSize: 16, fontWeight: '700' }}>{t('depth.sizeLine', { l: size.lengthMm, w: size.widthMm, a: size.areaMm2 })}</Text>
                ) : (
                  <GlassButton testID="skin-measure" title={t(depthPhoto ? 'depth.measureDepth' : 'depth.measureCoin')} icon="ruler" variant="glass" onPress={() => setSizing(true)} />
                )}
              </>
            )}
            <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
              {t('skin.askTitle')}
            </Text>
            {ANSWERS.map((a) => (
              <Pressable
                key={a}
                accessibilityRole="checkbox"
                accessibilityState={{ checked: answers[a] }}
                onPress={() => {
                  tick();
                  setAnswers((x) => ({ ...x, [a]: !x[a] }));
                }}
                style={({ pressed }) => ({ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 10, opacity: pressed ? 0.7 : 1 })}>
                <View style={{ width: 26, height: 26, borderRadius: 6, borderWidth: 2, borderColor: c.primary, backgroundColor: answers[a] ? c.primary : 'transparent' }} />
                <Text style={{ color: c.text, fontSize: 16, flex: 1 }}>{t(`skin.q_${a}` as MessageKey)}</Text>
              </Pressable>
            ))}
            <GlassButton testID="skin-photo-save" title={busy ? t('skin.saving') : t('skin.savePhoto')} size="lg" loading={busy} disabled={busy} onPress={savePhoto} />
            <GlassButton title={t('skin.retake')} variant="glass" disabled={busy} onPress={() => { setPending(null); setDepthPhoto(null); setSize(null); setSizing(false); }} />
          </GlassCard>
        ) : (
          useDepth && caps.depth ? (
            <View style={{ gap: 8 }}>
              <DepthCamera ref={depthRef} mode="photo" label={t('depth.cameraA11y')} />
              <Muted>{t('depth.photoHow')}</Muted>
              <GlassButton
                testID="skin-depth-capture"
                title={t('depth.takeDepth')}
                icon="camera.fill"
                size="lg"
                onPress={async () => {
                  try {
                    const ph = await depthRef.current!.capture();
                    setDepthPhoto(ph);
                    setPending({ uri: ph.uri });
                  } catch {
                    setMsg(t('depth.captureFailed'));
                  }
                }}
              />
              <GlassButton title={t('depth.useRegular')} variant="glass" onPress={() => setUseDepth(false)} />
              <GlassButton title={t('skin.cancel')} variant="glass" onPress={() => setTaking(false)} />
            </View>
          ) : (
            <SnapCamera testID="skin-camera" overlayUri={last ? uris[last.id] ?? last.data.uri : null} hint={last ? t('skin.lineUp') : t('skin.coinTip')} onPhoto={(ph) => { setDepthPhoto(null); setPending(ph); }} onCancel={() => setTaking(false)} />
          )
        )
      ) : (
        <GlassButton testID="skin-take" title={ps?.length ? t('skin.takeNext') : t('skin.takeFirst')} icon="camera.fill" size="lg" onPress={() => setTaking(true)} />
      )}
      {last && !taking ? <Muted style={{ fontSize: 14 }}>{t('skin.coinTip')}</Muted> : null}
      {msg ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.text, fontSize: 15 }}>
          {msg}
        </Text>
      ) : null}
      {msg === t('skin.skip_off') ? <GlassButton title={t('skin.turnOnAI')} variant="glass" onPress={() => router.push('/tools/ai-settings' as never)} /> : null}
      <GlassButton title={t('skin.deleteSpot')} variant="glass" onPress={del} />
    </View>
  );
}

/** Measured area over time (mm²), with the change since the photo before. Not a diagnosis: numbers only. */
function SizeTrend({ photos }: { photos: SnapItem<SkinPhoto>[] }) {
  const c = useTheme();
  const t = useT();
  const sized = photos.filter((p) => p.data.size && p.data.size.areaMm2 > 0).map((p) => ({ at: p.data.at, value: p.data.size!.areaMm2 }));
  if (!sized.length) return null;
  const n = sized.length;
  const pct = n > 1 ? areaChangePct(sized[n - 2].value, sized[n - 1].value) : null;
  return (
    <GlassCard gap={6} testID="skin-size-trend">
      {n > 1 ? <TrendBars title={t('depth.areaTrend')} points={sized} show={(v) => `${v}`} /> : <Text style={[Type.subheadline, { color: c.textSecondary, fontWeight: '700' }]}>{t('depth.areaTrend')}</Text>}
      <Text style={{ color: c.text, fontSize: 16, fontWeight: '600' }}>
        {pct == null ? t('depth.areaFirst', { a: sized[n - 1].value }) : t(pct === 0 ? 'depth.areaSame' : pct > 0 ? 'depth.areaUp' : 'depth.areaDown', { p: Math.abs(pct) })}
      </Text>
      <Muted style={{ fontSize: 13 }}>{t('depth.sizeNote')}</Muted>
    </GlassCard>
  );
}

/** Urgent care / 911, "Show a doctor soon" with the video visit price, healing, or keep watching. */
function AdviceCard({ advice, kind, tele, setTele }: { advice: SkinAdvice; kind: SpotKind; tele: boolean; setTele: (f: (v: boolean) => boolean) => void }) {
  const c = useTheme();
  const t = useT();
  const reasons = advice.reasons.map((r) => t(`skin.r_${r}` as MessageKey));
  if (advice.level === 'urgent')
    return (
      <View testID="skin-urgent" accessibilityRole="alert" style={{ gap: 10, padding: 16, borderRadius: Radius.card, borderWidth: 2, borderColor: c.danger, backgroundColor: c.glassFillOpaque }}>
        <Text accessibilityRole="header" style={{ color: c.text, fontSize: 21, fontWeight: '800' }}>
          {t('skin.urgentTitle')}
        </Text>
        {reasons.map((r) => (
          <Text key={r} style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>
            • {r}
          </Text>
        ))}
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('skin.urgentBody')}</Text>
        <GlassButton title={t('skin.findUrgent')} icon="cross.case.fill" variant="danger" onPress={() => router.push('/tools/nearby?inperson=1' as never)} />
        <GlassButton title={t('skin.call911')} icon="phone.fill" variant="glass" onPress={() => Linking.openURL('tel:911')} />
      </View>
    );
  if (advice.level === 'soon')
    return (
      <GlassCard tint="danger" gap={8} testID="skin-soon">
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {t('skin.soonTitle')}
        </Text>
        {reasons.map((r) => (
          <Text key={r} style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>
            • {r}
          </Text>
        ))}
        <Text style={{ color: c.text, fontSize: 16, lineHeight: 23 }}>{t('skin.soonBody', { cost: costText('tele', t).toLowerCase() })}</Text>
        <GlassButton title={tele ? t('skin.hideVideo') : t('skin.startVideo')} icon="video.fill" variant={tele ? 'glass' : 'primary'} onPress={() => setTele((v) => !v)} />
        {tele ? <TelehealthOptions night={isNight()} /> : null}
        <Muted style={{ fontSize: 14 }}>{t('skin.soonShare')}</Muted>
      </GlassCard>
    );
  if (advice.level === 'healing')
    return (
      <GlassCard tint="primary" gap={6} testID="skin-healing">
        <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
          {t('skin.healingTitle')}
        </Text>
        <Muted>{t(kind === 'mole' ? 'skin.watchBodyMole' : 'skin.healingBody')}</Muted>
      </GlassCard>
    );
  return (
    <GlassCard gap={6} testID="skin-watch">
      <Text accessibilityRole="header" style={[Type.headline, { color: c.text }]}>
        {t('skin.watchTitle')}
      </Text>
      <Muted>{t(kind === 'mole' ? 'skin.watchBodyMole' : 'skin.watchBody')}</Muted>
    </GlassCard>
  );
}
