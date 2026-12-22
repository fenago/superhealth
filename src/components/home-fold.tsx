import { useState, type ReactNode } from 'react';
import { Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { PressableScale } from '@/components/glass';
import { Frost, OnScene, sceneShadow } from '@/components/scene';

/**
 * A folded group on Home. Its cards are mounted all the time (so each one still decides on its own whether it has
 * something to say), but while folded they take no room and screen readers skip them. The fold row shows only
 * when at least one card inside has something; `open` starts it unfolded (Home does that when there is no
 * "Your next step" to lead with).
 */
export function HomeFold({ testID, sf, label, hideLabel, open: startOpen = false, children }: { testID: string; sf: string; label: string; hideLabel: string; open?: boolean; children: ReactNode }) {
  const [open, setOpen] = useState<boolean | null>(null);
  const [has, setHas] = useState(false);
  const shown = open ?? startOpen;
  return (
    <View style={{ gap: 12 }}>
      {has ? (
        <PressableScale testID={testID} accessibilityRole="button" accessibilityState={{ expanded: shown }} haptic="selection" onPress={() => setOpen(!shown)}>
          <Frost radius={22} style={{ flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 12 }}>
            <Icon sf={sf} size={18} color={OnScene.text} />
            <Text style={{ flex: 1, color: OnScene.text, fontSize: 16, fontWeight: '600', ...sceneShadow }}>{shown ? hideLabel : label}</Text>
            <Icon sf={shown ? 'chevron.up' : 'chevron.down'} size={14} color={OnScene.soft} />
          </Frost>
        </PressableScale>
      ) : null}
      <View
        style={shown ? undefined : { height: 0, overflow: 'hidden' }}
        accessibilityElementsHidden={!shown}
        importantForAccessibility={shown ? 'auto' : 'no-hide-descendants'}
        pointerEvents={shown ? 'auto' : 'none'}>
        {/* Folded, the cards sit out of the flow (absolute), so they keep their own height and can be measured. */}
        <View style={shown ? { gap: 12 } : { gap: 12, position: 'absolute', left: 0, right: 0, top: 0, opacity: 0 }} onLayout={(e) => setHas(e.nativeEvent.layout.height > 1)}>
          {children}
        </View>
      </View>
    </View>
  );
}
