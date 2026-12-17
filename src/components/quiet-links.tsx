import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { announce, tick } from '@/lib/haptics';
import type { LinkDo, Picked, RowLink } from '@/lib/next-steps/links';
import type { RowLinks } from '@/lib/next-steps/use-row-links';

/**
 * The quiet link on one medicine, result or reading: a small picture with a few words, always in the same place, and
 * "More" for the rest. `about` names the row for VoiceOver. `onAsk` opens the field the link fills in, right on the row.
 */
export function QuietLinks({ id, about, use, onAsk }: { id: string; about: string; use: RowLinks; onAsk?: (go: Exclude<LinkDo, { route: string }>) => void }) {
  const picked = use.links.get(id);
  if (!picked || (!picked.top && !picked.more.length)) return null;
  return <Links id={id} about={about} picked={picked} use={use} onAsk={onAsk} />;
}

function Links({ id, about, picked, use, onAsk }: { id: string; about: string; picked: Picked; use: RowLinks; onAsk?: (go: Exclude<LinkDo, { route: string }>) => void }) {
  const c = useTheme();
  const t = useT();
  const [open, setOpen] = useState(false);
  const { top, more } = picked;
  const { seen, act } = use;
  useEffect(() => {
    if (top) seen(top);
    // Once per link, not each time the page draws.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [top?.id, seen]);

  const go = (l: RowLink) => {
    tick();
    act(l, 'opened').catch(() => {});
    setOpen(false);
    if ('route' in l.go) router.push(l.go.route as never);
    else onAsk?.(l.go);
  };
  const link = (l: RowLink) => (
    <Pressable
      key={l.id}
      testID={`quiet-${l.id.split(':').pop()}-${id}`}
      accessibilityRole={'route' in l.go ? 'link' : 'button'}
      accessibilityLabel={`${t(l.label, l.vars)}. ${about}`}
      onPress={() => go(l)}
      style={({ pressed }) => [{ flexDirection: 'row', alignItems: 'center', gap: 7, minHeight: 44, flexShrink: 1 }, pressed && { opacity: 0.6 }]}>
      <Icon sf={l.sf} size={17} color={c.link} />
      <Text style={[Type.subheadline, { color: c.link, fontWeight: '600', flexShrink: 1 }]}>{t(l.label, l.vars)}</Text>
    </Pressable>
  );
  return (
    <View testID={`quiet-links-${id}`}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        {top ? link(top) : null}
        {more.length || top ? (
          <Pressable
            testID={`quiet-more-${id}`}
            accessibilityRole="button"
            accessibilityLabel={`${t(open ? 'rowlink.less' : 'rowlink.more')}. ${about}`}
            accessibilityState={{ expanded: open }}
            onPress={() => {
              tick();
              setOpen((x) => !x);
            }}
            style={({ pressed }) => [{ minHeight: 44, minWidth: 44, justifyContent: 'center' }, pressed && { opacity: 0.6 }]}>
            <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t(open ? 'rowlink.less' : 'rowlink.more')}</Text>
          </Pressable>
        ) : null}
      </View>
      {open ? (
        <View>
          {more.map(link)}
          {top ? (
            <Pressable
              testID={`quiet-no-${id}`}
              accessibilityRole="button"
              onPress={() => {
                setOpen(false);
                act(top, 'not_for_me').then(() => announce(t('rowlink.noDone'))).catch(() => {});
              }}
              style={({ pressed }) => [{ minHeight: 44, justifyContent: 'center' }, pressed && { opacity: 0.6 }]}>
              <Text style={[Type.subheadline, { color: c.textSecondary }]}>{t('rowlink.no', { what: t(top.label, top.vars) })}</Text>
            </Pressable>
          ) : null}
        </View>
      ) : null}
    </View>
  );
}
