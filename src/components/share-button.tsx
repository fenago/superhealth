/**
 * <ShareButton/>: one button that opens the phone's share sheet, so the person picks where it goes
 * (Messages, Mail, Files, AirDrop, print). Health items can go as a clean one-page PDF or as a
 * message, and always carry the line "This includes health details. Only share with people you trust."
 *
 * Pick what to share with `kind`:
 *   <ShareButton kind="labs" />                          newest result of every test (active person)
 *   <ShareButton kind="labs" reportId={id} />            one imported report: table plus trend notes
 *   <ShareButton kind="visit" visit={{ date, doctor, reason, said, nextSteps: [...], medChanges: [...], followUp }} />
 *   <ShareButton kind="emergency" />                     the saved emergency card (or pass info={...})
 *   <ShareButton kind="prices" title="Metformin 500 mg, 30 pills" items={priceItems} note="..." />
 *                                                        items: same shape as PriceItem (components/charts.tsx)
 *   <ShareButton kind="place" place={{ name, address?, phone?, note?, mapsQuery? }} />
 *   <ShareButton kind="invite" />                        "Invite someone to Super Health" with APP_LINK
 *   <ShareButton kind="text" message="..." url?="..." title?="..." health? />
 *   <ShareButton kind="html" title="For my doctor" html={async () => '<html>…'} message={async () => '…'} health />
 *                                                        any ready-made page: a PDF of `html`, or `message` as text
 *
 * Common props:
 *   label    Button text (default "Share", or "Invite someone to Super Health" for invite).
 *   variant  'button' (glass button, default), 'link' (small text link) or 'icon' (44pt share icon).
 *   color    Text/icon color for 'link' and 'icon'.
 *   privacy  Show the privacy line under the button. Default: on for health kinds with variant 'button'.
 *   testID
 */
import { useState } from 'react';
import { Alert, Platform, Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { GlassButton } from '@/components/glass';
import { makeQr } from '@/components/qr';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { iceText, loadIce, type EmergencyInfo } from '@/lib/emergency';
import { announce, tick } from '@/lib/haptics';
import { useLang, type Lang } from '@/lib/i18n';
import { loadLabSeries } from '@/lib/lab-store';
import { activeId, activePerson } from '@/lib/people';
import {
  emergencyHTML,
  inviteText,
  labsHTML,
  labsText,
  placeText,
  pricesHTML,
  pricesText,
  shareText,
  sharePDF,
  visitHTML,
  visitText,
  APP_LINK,
  type PriceRow,
  type SharePlace,
  type ShareResult,
  type VisitSummary,
} from '@/lib/share';

type Common = { label?: string; variant?: 'button' | 'link' | 'icon'; color?: string; privacy?: boolean; testID?: string };

export type ShareButtonProps = Common &
  (
    | { kind: 'labs'; reportId?: string; personId?: string }
    | { kind: 'visit'; visit: VisitSummary }
    | { kind: 'emergency'; info?: EmergencyInfo }
    | { kind: 'prices'; title: string; items: PriceRow[]; note?: string }
    | { kind: 'place'; place: SharePlace }
    | { kind: 'invite' }
    | { kind: 'text'; message: string; url?: string; title?: string; health?: boolean }
    | { kind: 'html'; title: string; html: () => Promise<string>; message: () => Promise<string>; health?: boolean }
  );

/** What a press makes: a PDF and a message (person picks), or just a message. */
type Job = { title: string; health: boolean; pdf?: () => Promise<string>; text: () => Promise<{ message: string; url?: string }> };

function jobFor(p: ShareButtonProps, lang: Lang, tr: ReturnType<typeof useT>): Job {
  switch (p.kind) {
    case 'labs': {
      const id = p.personId ?? activeId();
      const person = activePerson();
      const name = person.id === id && person.relation !== 'me' ? person.name : undefined;
      // Sensitive tests (HIV, STD, pregnancy, drug screen, or marked sensitive) are never in a share.
      const series = () => loadLabSeries(id).then((all) => all.filter((x) => !x.sensitive));
      return {
        title: tr('share.labsTitle'),
        health: true,
        pdf: async () => labsHTML(await series(), { reportId: p.reportId, name, lang }),
        text: async () => ({ message: labsText(await series(), { reportId: p.reportId, name, lang }) }),
      };
    }
    case 'visit':
      return { title: p.visit.title || tr('share.visitTitle'), health: true, pdf: async () => visitHTML(p.visit, lang), text: async () => ({ message: visitText(p.visit, lang) }) };
    case 'emergency': {
      const info = async () => p.info ?? (await loadIce());
      return {
        title: tr('share.iceTitle'),
        health: true,
        pdf: async () => {
          const v = await info();
          if (!v) throw new Error('no card');
          return emergencyHTML(v, lang, makeQr(iceText(v)).createDataURL(4, 2));
        },
        text: async () => {
          const v = await info();
          if (!v) throw new Error('no card');
          return { message: iceText(v) };
        },
      };
    }
    case 'prices':
      return { title: tr('share.pricesTitle'), health: false, pdf: async () => pricesHTML(p, lang), text: async () => ({ message: pricesText(p, lang) }) };
    case 'place':
      return { title: p.place.name, health: false, text: async () => placeText(p.place, lang) };
    case 'invite':
      return { title: tr('share.invite'), health: false, text: async () => ({ message: inviteText(lang), url: APP_LINK }) };
    case 'text':
      return { title: p.title ?? tr('share.share'), health: !!p.health, text: async () => ({ message: p.message, url: p.url }) };
    case 'html':
      return { title: p.title, health: !!p.health, pdf: p.html, text: async () => ({ message: await p.message() }) };
  }
}

export function ShareButton(props: ShareButtonProps) {
  const { variant = 'button', color, testID } = props;
  const c = useTheme();
  const t = useT();
  const { lang } = useLang();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const job = jobFor(props, lang, t);
  const label = props.label ?? (props.kind === 'invite' ? t('share.invite') : props.kind === 'place' ? t('share.sharePlace') : t('share.share'));
  const showPrivacy = props.privacy ?? (job.health && variant === 'button');

  const run = async (how: 'pdf' | 'text') => {
    setBusy(true);
    setErr('');
    let r: ShareResult = 'failed';
    try {
      if (how === 'pdf' && job.pdf) r = await sharePDF(await job.pdf(), job.title);
      else r = await shareText({ ...(await job.text()), title: job.title });
    } catch {
      r = 'failed';
    }
    setBusy(false);
    if (r === 'failed') {
      announce(t('share.failed'));
      // The icon sits in a narrow column, so it tells with an alert instead of a line of text.
      if (variant === 'icon') Alert.alert(t('share.failed'));
      else setErr(t('share.failed'));
    }
  };

  const press = () => {
    tick();
    if (!job.pdf) return run('text');
    // The web has no button alerts: print the PDF there.
    if (Platform.OS === 'web') return run('pdf');
    Alert.alert(t('share.howSend'), [job.health ? t('share.privacy') : '', t('share.youPick')].filter(Boolean).join('\n\n'), [
      { text: t('share.asPdf'), onPress: () => run('pdf') },
      { text: t('share.asText'), onPress: () => run('text') },
      { text: t('share.cancel'), style: 'cancel' },
    ]);
  };

  const hint = [t('share.shareHint'), job.health ? t('share.privacy') : ''].filter(Boolean).join('. ');
  const fg = color ?? c.link;
  return (
    <View style={{ gap: 6 }}>
      {variant === 'icon' ? (
        <Pressable
          testID={testID ?? `share-${props.kind}`}
          accessibilityRole="button"
          accessibilityLabel={label}
          accessibilityHint={hint}
          accessibilityState={{ busy }}
          disabled={busy}
          hitSlop={6}
          onPress={press}
          style={({ pressed }) => ({ width: 44, height: 44, alignItems: 'center', justifyContent: 'center', opacity: pressed || busy ? 0.5 : 1 })}>
          <Icon sf="square.and.arrow.up" size={20} color={fg} />
        </Pressable>
      ) : variant === 'link' ? (
        <Pressable
          testID={testID ?? `share-${props.kind}`}
          accessibilityRole="button"
          accessibilityHint={hint}
          accessibilityState={{ busy }}
          disabled={busy}
          hitSlop={8}
          onPress={press}
          style={({ pressed }) => ({ minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: 6, opacity: pressed || busy ? 0.6 : 1 })}>
          <Icon sf="square.and.arrow.up" size={16} color={fg} />
          <Text style={{ color: fg, fontSize: 15, fontWeight: '700' }}>{label}</Text>
        </Pressable>
      ) : (
        <GlassButton testID={testID ?? `share-${props.kind}`} title={label} icon="square.and.arrow.up" variant="glass" loading={busy} disabled={busy} onPress={press} />
      )}
      {showPrivacy ? <Text style={{ color: c.textSecondary, fontSize: 13.5, lineHeight: 19 }}>{t('share.privacy')}</Text> : null}
      {err ? (
        <Text accessibilityLiveRegion="polite" style={{ color: c.danger, fontSize: 14 }}>
          {err}
        </Text>
      ) : null}
    </View>
  );
}
