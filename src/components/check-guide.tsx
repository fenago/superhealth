import { Image } from 'expo-image';
import { Pressable, Text, View } from 'react-native';

import { Icon } from '@/components/calm';
import { Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT } from '@/i18n';
import { useCues, useVoiceOn } from '@/lib/voice-cues';

/**
 * How to do a check, seen and heard: a drawing of where the phone goes, and a button that reads the steps out loud.
 * Drawings are small SVGs made here (no picture files), so they work offline.
 */
export type CheckPose = 'lung' | 'chest' | 'breathe' | 'face' | 'walk' | 'chair' | 'arm' | 'lap' | 'toe' | 'ankle' | 'tap';

const SKIN = '#8D5524';
const DARK = '#6B3E17';
const HAIR = '#1E1512';
const SHIRT = '#2A7F9E';
const PANTS = '#34435E';
const WOOD = '#C79A63';
const MARK = '#E4572E';
const line = (d: string, c: string, w: number, more = '') => `<path d="${d}" stroke="${c}" stroke-width="${w}" fill="none" stroke-linecap="round" stroke-linejoin="round" ${more}/>`;
/** A phone seen from the side or front, turned around its middle. */
const phone = (x: number, y: number, w: number, h: number, turn = 0) =>
  `<g transform="rotate(${turn} ${x + w / 2} ${y + h / 2})"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(6, w / 2.5)}" fill="#14181F"/><rect x="${x + 2.5}" y="${y + 4}" width="${w - 5}" height="${h - 8}" rx="2.5" fill="#61D8FE"/></g>`;
const arrow = (x1: number, y1: number, x2: number, y2: number) => {
  const a = Math.atan2(y2 - y1, x2 - x1);
  const tip = (s: number) => `${(x2 - 11 * Math.cos(a + s)).toFixed(1)} ${(y2 - 11 * Math.sin(a + s)).toFixed(1)}`;
  return line(`M${x1} ${y1} L${x2} ${y2} M${tip(0.5)} L${x2} ${y2} L${tip(-0.5)}`, MARK, 4);
};
/** Head seen from the side, looking right. */
const headSide = (x: number, y: number) =>
  `<path d="M${x + 22} ${y - 4} l9 8 l-9 4 z" fill="${SKIN}"/><circle cx="${x}" cy="${y}" r="25" fill="${SKIN}"/><path d="M${x - 25} ${y + 2} a25 25 0 0 1 42 -20 q-14 4 -22 6 q-6 16 -20 14 z" fill="${HAIR}"/><circle cx="${x + 14}" cy="${y - 3}" r="2.6" fill="#1A1A1A"/><path d="M${x - 4} ${y + 1} q-6 4 0 9" stroke="${DARK}" stroke-width="3" fill="none"/>`;

const DRAW: Record<CheckPose, string> = {
  // Sitting up, arm straight out, the bottom edge of the phone toward the mouth, air going across to it.
  lung: `<path d="M38 190 v-44 q0 -34 34 -34 h10 q30 0 30 34 v44 z" fill="${SHIRT}"/><rect x="66" y="92" width="20" height="26" fill="${SKIN}"/>${headSide(80, 70)}<ellipse cx="102" cy="85" rx="6" ry="4.5" fill="${DARK}"/>${line('M88 134 L152 138', SHIRT, 20)}${line('M152 138 L244 104', SKIN, 14)}${phone(228, 52, 20, 70, 58)}<circle cx="246" cy="98" r="10" fill="${SKIN}"/><circle cx="208" cy="106" r="6" fill="${MARK}"/>${line('M114 84 q20 -8 42 2 t42 10', '#FFFFFF', 4, 'opacity="0.95"')}${line('M114 95 q20 -6 40 2 t40 8', '#FFFFFF', 4, 'opacity="0.75"')}${arrow(138, 62, 200, 78)}${line('M108 168 H238 M108 160 v16 M238 160 v16', MARK, 3)}`,
  // Lying on the back, phone flat on the chest.
  chest: `<rect x="14" y="132" width="292" height="26" rx="8" fill="${WOOD}"/><rect x="22" y="106" width="62" height="28" rx="12" fill="#F4F1EA"/><path d="M92 132 q0 -38 30 -38 h66 q22 0 26 38 z" fill="${SHIRT}"/><path d="M208 132 q-2 -30 16 -30 h62 q12 0 12 14 v16 z" fill="${PANTS}"/><circle cx="66" cy="94" r="25" fill="${SKIN}"/><path d="M42 98 a25 25 0 0 1 20 -29 q-4 12 -4 20 q-10 2 -16 9 z" fill="${HAIR}"/><path d="M70 72 q8 -12 13 4 z" fill="${SKIN}"/><path d="M60 82 q5 -4 9 0" stroke="#1A1A1A" stroke-width="3" fill="none"/><path d="M84 88 q-5 3 -3 8" stroke="${DARK}" stroke-width="3" fill="none" stroke-linecap="round"/>${phone(126, 84, 52, 12)}${arrow(152, 36, 152, 74)}${line('M112 66 q-8 10 0 20 M192 66 q8 10 0 20', MARK, 3)}`,
  // Phone propped up on a table, chest in view.
  breathe: `<path d="M40 190 v-46 q0 -34 36 -34 h8 q32 0 32 34 v46 z" fill="${SHIRT}"/><rect x="66" y="92" width="20" height="24" fill="${SKIN}"/>${headSide(80, 68)}${line('M78 134 q8 30 40 34', SHIRT, 18)}<rect x="190" y="158" width="118" height="10" rx="3" fill="${WOOD}"/><rect x="292" y="168" width="8" height="22" fill="${WOOD}"/><rect x="200" y="168" width="8" height="22" fill="${WOOD}"/><path d="M252 158 l16 -30 l8 30 z" fill="#9AA4B2"/>${phone(240, 98, 16, 60, -8)}<path d="M236 122 L122 112 L122 168 Z" fill="#61D8FE" opacity="0.35"/>${line('M98 124 q14 18 0 38', '#FFFFFF', 4)}${arrow(126, 140, 148, 140)}${arrow(148, 152, 126, 152)}`,
  // The face filling the ring on the phone, the phone in front of the face.
  face: `<path d="M22 190 q2 -44 46 -44 h16 q44 0 46 44 z" fill="${SHIRT}"/><rect x="64" y="120" width="24" height="32" fill="${SKIN}"/>${headSide(78, 92)}${line('M104 168 q52 10 84 -34', SKIN, 14)}${phone(180, 62, 18, 70, 4)}<circle cx="190" cy="126" r="10" fill="${SKIN}"/>${line('M112 46 H182 M112 38 v16 M182 38 v16', MARK, 3)}<rect x="226" y="30" width="78" height="136" rx="12" fill="#14181F"/><rect x="232" y="38" width="66" height="120" rx="6" fill="#BFEFFF"/><path d="M238 158 q2 -24 27 -24 q25 0 27 24 z" fill="${SHIRT}"/><ellipse cx="265" cy="94" rx="20" ry="25" fill="${SKIN}"/><path d="M245 90 q0 -26 20 -26 q20 0 20 26 q-10 -14 -20 -14 q-10 0 -20 14 z" fill="${HAIR}"/><circle cx="257" cy="94" r="2.4" fill="#1A1A1A"/><circle cx="273" cy="94" r="2.4" fill="#1A1A1A"/><path d="M258 106 q7 5 14 0" stroke="#3B1E0B" stroke-width="3" fill="none"/><ellipse cx="265" cy="94" rx="28" ry="36" fill="none" stroke="#2FBF71" stroke-width="5"/>`,
  // Walking at a normal pace, phone in the pocket.
  walk: `${line('M20 180 H300', '#8A93A3', 4)}${headSide(140, 36)}<path d="M118 66 q22 -10 42 0 l4 52 h-48 z" fill="${SHIRT}"/>${line('M128 78 L106 112', SKIN, 11)}${line('M154 78 L178 108', SKIN, 11)}${line('M130 118 L114 146 L96 174', PANTS, 16)}${line('M150 118 L172 144 L180 174', PANTS, 16)}${phone(142, 112, 15, 26, -22)}${line('M172 178 h18 M88 178 h16', HAIR, 8)}${arrow(212, 100, 272, 100)}`,
  // From sitting to standing, phone held flat on the chest.
  chair: `${line('M14 182 H306', '#8A93A3', 4)}<path d="M42 182 V62 M42 122 H98 V182" stroke="${WOOD}" stroke-width="9" fill="none"/>${headSide(76, 34)}<path d="M54 62 q20 -8 40 0 l2 56 h-42 z" fill="${SHIRT}"/>${line('M74 112 H122 V176', PANTS, 16)}${phone(86, 72, 11, 30)}${line('M62 78 Q74 100 92 86', SKIN, 10)}${arrow(146, 112, 188, 74)}${headSide(236, 28)}<path d="M214 56 q20 -8 42 0 l2 58 h-46 z" fill="${SHIRT}"/>${line('M226 114 V176 M246 114 V176', PANTS, 16)}${phone(248, 66, 11, 30)}${line('M224 74 Q236 96 254 80', SKIN, 10)}`,
  // Arm straight out at shoulder height.
  arm: `<path d="M38 190 v-40 q0 -34 34 -34 h10 q30 0 30 34 v40 z" fill="${SHIRT}"/><rect x="66" y="96" width="20" height="26" fill="${SKIN}"/>${headSide(80, 72)}${line('M86 134 L150 130', SHIRT, 20)}${line('M150 130 L238 126', SKIN, 14)}${phone(230, 92, 18, 56)}<circle cx="238" cy="126" r="10" fill="${SKIN}"/>${line('M262 100 q10 12 0 24 M274 94 q14 18 0 36', MARK, 3)}`,
  // Sitting, forearm resting, phone in the hand.
  lap: `${line('M14 182 H306', '#8A93A3', 4)}<path d="M72 182 V72 M72 132 H142 V182" stroke="${WOOD}" stroke-width="9" fill="none"/>${headSide(110, 42)}<path d="M88 70 q20 -8 42 0 l2 58 h-46 z" fill="${SHIRT}"/>${line('M106 122 H176 V176', PANTS, 18)}${line('M112 82 L124 112', SHIRT, 14)}${line('M124 112 L182 108', SKIN, 12)}${phone(178, 78, 15, 38, 10)}<circle cx="184" cy="108" r="8" fill="${SKIN}"/>${arrow(242, 96, 208, 98)}`,
  // The phone's edge against the top of the big toe.
  toe: `<path d="M40 24 q30 -8 56 2 l6 88 q60 10 108 34 q22 12 14 30 H70 q-28 0 -28 -34 z" fill="${SKIN}"/><path d="M206 148 q18 8 14 22" stroke="${DARK}" stroke-width="3" fill="none"/>${phone(200, 66, 22, 78, 24)}${line('M246 92 q12 10 4 24 M262 84 q18 18 6 40', MARK, 4)}${arrow(160, 60, 184, 120)}`,
  // Around the ankle and calf.
  ankle: `${line('M20 182 H300', '#8A93A3', 4)}<path d="M130 10 q26 -6 48 0 q8 50 -4 104 q2 18 34 34 q24 12 18 32 H128 q-8 -20 2 -54 q-12 -60 0 -116 z" fill="${SKIN}"/>${phone(240, 62, 20, 58, 6)}<ellipse cx="152" cy="92" rx="84" ry="26" fill="none" stroke="${MARK}" stroke-width="4" stroke-dasharray="10 8"/>${arrow(92, 112, 70, 98)}`,
  // Phone flat on a table, one finger.
  tap: `<path d="M20 150 L70 70 H280 L306 150 Z" fill="${WOOD}"/><path d="M118 138 L138 82 H206 L212 138 Z" fill="#14181F"/><path d="M126 133 L143 87 H201 L205 133 Z" fill="#61D8FE"/><circle cx="154" cy="112" r="9" fill="#FFFFFF"/><circle cx="186" cy="112" r="9" fill="#FFFFFF"/>${line('M262 34 Q236 44 222 72 L190 106', SKIN, 16)}<circle cx="268" cy="30" r="24" fill="${SKIN}"/>${line('M172 88 q10 -8 20 0', MARK, 3)}`,
};

const uri = (pose: CheckPose) => `data:image/svg+xml;base64,${btoa(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 194" width="960" height="582"><rect width="320" height="194" rx="14" fill="#A9C9D8"/>${DRAW[pose]}</svg>`)}`;
const cache: Partial<Record<CheckPose, string>> = {};

export function CheckPicture({ pose, label }: { pose: CheckPose; label: string }) {
  cache[pose] ??= uri(pose);
  return <Image testID={`pose-${pose}`} accessible accessibilityRole="image" accessibilityLabel={label} source={{ uri: cache[pose] }} style={{ width: '100%', aspectRatio: 320 / 194, borderRadius: 16 }} contentFit="contain" />;
}

/** The drawing (when there is one), "Hear how", and the voice switch. `how`: the same steps the screen shows in words. */
export function CheckGuide({ pose, how }: { pose?: CheckPose; how: string }) {
  const c = useTheme();
  const t = useT();
  const cue = useCues();
  const [voice, setVoice] = useVoiceOn();
  const pill = (id: string, sf: string, label: string, onPress: () => void, state?: boolean) => (
    <Pressable
      testID={id}
      accessibilityRole={state == null ? 'button' : 'switch'}
      accessibilityState={state == null ? undefined : { checked: state }}
      onPress={onPress}
      style={({ pressed }) => ({ flexGrow: 1, minHeight: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8, paddingHorizontal: 14, borderRadius: 22, backgroundColor: c.backgroundElement, opacity: pressed ? 0.7 : 1 })}>
      <Icon sf={sf} size={18} color={c.text} />
      <Text style={[Type.subheadline, { color: c.text, fontWeight: '700' }]}>{label}</Text>
    </Pressable>
  );
  return (
    <View style={{ gap: 10 }} testID="check-guide">
      {pose ? <CheckPicture pose={pose} label={how} /> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {pill('guide-hear', 'play.fill', t('numbers.hearHow'), () => cue(how, { now: true, force: true }))}
        {pill('guide-voice', voice ? 'speaker.wave.2.fill' : 'speaker.slash.fill', t(voice ? 'numbers.voiceOn' : 'numbers.voiceOff'), () => setVoice(!voice), voice)}
      </View>
    </View>
  );
}
