import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Linking, Text, type StyleProp, type TextStyle } from 'react-native';

import { useTheme } from '@/hooks/use-theme';
import { routeForAnchor, type Run, type Tr } from '@/lib/content';
import { pickRuns, useLang } from '@/lib/i18n';

export function openLink(href: string) {
  if (href.startsWith('#')) {
    const r = routeForAnchor(href);
    if (r) router.push(r as never);
    return;
  }
  if (/^(tel|mailto|sms):/.test(href)) {
    Linking.openURL(href).catch(() => {});
    return;
  }
  const url = /^https?:\/\//.test(href) ? href : 'https://' + href;
  WebBrowser.openBrowserAsync(url).catch(() => Linking.openURL(url).catch(() => {}));
}

// Phone numbers like 1-800-222-1222 or 877-947-6411, and bare web addresses like goodrx.com/care
const AUTO =
  /(\b1-\d{3}-\d{3}-\d{4}\b|\b\d{3}-\d{3}-\d{4}\b|\b(?:[a-z0-9-]+\.)+(?:com|org|gov|co|io|net|edu)(?:\/[\w\-./?=&%]*[\w/])?)/gi;

function autoLink(text: string, base: StyleProp<TextStyle>, linkColor: string, keyBase: string) {
  const parts = text.split(AUTO);
  if (parts.length === 1) return text;
  return parts.map((part, i) => {
    if (i % 2 === 0) return part;
    const isPhone = /^\d|^1-/.test(part);
    const href = isPhone ? 'tel:' + part.replace(/[^\d]/g, '') : part;
    return (
      <Text
        key={keyBase + i}
        style={[base, { color: linkColor, textDecorationLine: 'underline' }]}
        onPress={() => openLink(href)}
        accessibilityRole="link">
        {part}
      </Text>
    );
  });
}

const PILL_STYLE: Record<string, [string, string]> = {};

export function RichText({
  runs,
  tr,
  style,
  selectable,
}: {
  runs: Run[] | undefined;
  tr?: Tr;
  style?: StyleProp<TextStyle>;
  selectable?: boolean;
}) {
  const c = useTheme();
  const { lang } = useLang();
  const rs = pickRuns(runs, tr, lang);
  const pillColors: Record<string, [string, string]> = {
    'r-Strong': [c.strong, c.strongBg],
    'r-Good': [c.good, c.goodBg],
    'r-Modest': [c.modest, c.modestBg],
    'r-Weak': [c.weak, c.weakBg],
    'r-Skip': [c.skip, c.skipBg],
    's-ok': [c.strong, c.strongBg],
    's-watch': [c.modest, c.modestBg],
    's-high': [c.skip, c.skipBg],
    'i-decides': [c.onPrimary, c.primary],
    'i-useful': [c.good, c.goodBg],
    'i-rarely': [c.weak, c.weakBg],
    'i-skip': [c.skip, c.skipBg],
    ...PILL_STYLE,
  };
  return (
    <Text selectable={selectable} style={[{ color: c.text, fontSize: 15.5, lineHeight: 23 }, style]}>
      {rs.map((r, i) => {
        if (r.pill) {
          const [fg, bg] = pillColors[r.pill] ?? [c.text, c.backgroundSelected];
          return (
            <Text key={i} style={{ color: fg, backgroundColor: bg, fontWeight: '700', fontSize: 13 }}>
              {` ${r.t} `}
              <Text style={{ backgroundColor: 'transparent' }}> </Text>
            </Text>
          );
        }
        const st: TextStyle = { ...(r.b ? { fontWeight: '700' } : null), ...(r.i ? { fontStyle: 'italic' } : null) };
        if (r.href) {
          return (
            <Text
              key={i}
              accessibilityRole="link"
              style={[st, { color: c.link, textDecorationLine: 'underline' }]}
              onPress={() => openLink(r.href!)}>
              {r.t}
            </Text>
          );
        }
        return (
          <Text key={i} style={st}>
            {autoLink(r.t, st, c.link, String(i))}
          </Text>
        );
      })}
    </Text>
  );
}
