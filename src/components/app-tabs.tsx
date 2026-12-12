import { NativeTabs } from 'expo-router/native-tabs';

import { NATIVE_GLASS } from '@/components/glass';
import { useTheme } from '@/hooks/use-theme';
import { t, useLang } from '@/lib/i18n';

export default function AppTabs() {
  const c = useTheme();
  const { lang } = useLang();
  return (
    <NativeTabs
      // Older iPhones (before iOS 26) and Android: a solid bar, so nothing on the page shows through it
      // and looks tappable when the bar is really in the way.
      backgroundColor={NATIVE_GLASS ? undefined : '#15171F'}
      blurEffect={NATIVE_GLASS ? undefined : 'none'}
      disableTransparentOnScrollEdge={!NATIVE_GLASS}
      minimizeBehavior="onScrollDown"
      indicatorColor={c.primarySoft}
      tintColor={NATIVE_GLASS ? c.accent : '#61D8FE'}
      iconColor={NATIVE_GLASS ? undefined : 'rgba(255,255,255,0.7)'}
      labelStyle={NATIVE_GLASS ? { selected: { color: c.accent } } : { color: 'rgba(255,255,255,0.7)', selected: { color: '#61D8FE' } }}>
      <NativeTabs.Trigger name="(home)">
        <NativeTabs.Trigger.Label>{t('home', lang)}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md="home" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="build">
        <NativeTabs.Trigger.Label>{t('myHealth', lang)}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'heart.text.square', selected: 'heart.text.square.fill' }} md="checklist" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="guide">
        <NativeTabs.Trigger.Label>{t('learn', lang)}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'book', selected: 'book.fill' }} md="menu_book" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="chat">
        <NativeTabs.Trigger.Label>{t('chat', lang)}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'bubble.left.and.bubble.right', selected: 'bubble.left.and.bubble.right.fill' }} md="chat" />
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name="more">
        <NativeTabs.Trigger.Label>{t('more', lang)}</NativeTabs.Trigger.Label>
        <NativeTabs.Trigger.Icon sf={{ default: 'ellipsis.circle', selected: 'ellipsis.circle.fill' }} md="more_horiz" />
      </NativeTabs.Trigger>
    </NativeTabs>
  );
}
