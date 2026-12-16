import { useState, type ReactNode } from 'react';
import { Modal, Pressable, ScrollView, Text, useWindowDimensions, View } from 'react-native';

import { Icon } from '@/components/calm';
import { GlassButton, useReduceMotion } from '@/components/glass';
import { Radius, Type } from '@/constants/theme';
import { useTheme } from '@/hooks/use-theme';
import { useT, type MessageKey } from '@/i18n';

/**
 * The "How Super Health works" diagram (/more/how-it-works), drawn with plain Views (no SVG library
 * in the project). It wraps instead of scrolling sideways: columns and tile grids stack when the
 * phone is narrow or the text is large. Every part is a button that opens a short note.
 * VoiceOver reads the `how.summary` text alternative first, then each part as a button.
 * Copy: src/i18n/how.ts.
 */

/** Parts of the diagram. Each has how.<id>T (title), how.<id>S (one-line sub) and how.<id>B (the note). */
type PartId =
  | 'data' | 'readers' | 'question' | 'answers'
  | 'pg' | 'plugin' | 'engine' | 'views' | 'learn'
  | 'db' | 'records' | 'tables' | 'words' | 'vectors'
  | 'synthea' | 'gpu' | 'model';

const ICON: Record<PartId, string> = {
  data: 'photo.on.rectangle',
  readers: 'doc.text.viewfinder',
  question: 'bubble.left.and.bubble.right',
  answers: 'chart.xyaxis.line',
  pg: 'point.3.connected.trianglepath.dotted',
  plugin: 'cross.case',
  engine: 'gearshape',
  views: 'globe',
  learn: 'brain.head.profile',
  db: 'lock.shield.fill',
  records: 'doc.fill',
  tables: 'list.bullet.clipboard',
  words: 'doc.text.magnifyingglass',
  vectors: 'square.grid.2x2',
  synthea: 'person.3',
  gpu: 'server.rack',
  model: 'iphone',
};

/** Not shipped yet: shown with a "Coming in the next update" tag. Remove 'learn' when the graph model ships. */
const SOON = new Set<PartId>(['learn']);

/** 1 on a 390-point-wide phone; a little smaller or larger on other widths (never wider than the screen). */
function useScale() {
  const { width } = useWindowDimensions();
  return Math.min(1.15, Math.max(0.85, width / 390));
}

function Arrow({ sf, color, label }: { sf: string[]; color: string; label?: string }) {
  const s = useScale();
  return (
    <View
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
      style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 2, paddingVertical: 2 * s }}>
      {sf.map((n) => (
        <Icon key={n} sf={n} size={18 * s} color={color} />
      ))}
      {label ? <Text style={[Type.caption1, { color, marginLeft: 4 }]}>{label}</Text> : null}
    </View>
  );
}

function Tile({ id, onOpen, compact }: { id: PartId; onOpen: (id: PartId) => void; compact?: boolean }) {
  const c = useTheme();
  const t = useT();
  const s = useScale();
  const k = (x: string) => t(`how.${id}${x}` as MessageKey);
  const soon = SOON.has(id);
  const title = k('T');
  const sub = k('S');
  return (
    <Pressable
      testID={`how-tile-${id}`}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}.${soon ? ` ${t('how.soon')}.` : ''}`}
      accessibilityHint={t('how.hint')}
      onPress={() => onOpen(id)}
      style={({ pressed }) => ({
        flexGrow: compact ? 1 : undefined,
        flexBasis: compact ? 130 * s : undefined,
        minWidth: compact ? 130 * s : undefined,
        minHeight: 44,
        padding: 10 * s,
        gap: 4,
        borderRadius: Radius.md,
        backgroundColor: pressed ? c.backgroundSelected : c.glassFill,
        borderWidth: 1,
        borderColor: soon ? c.line : c.glassStroke,
        borderStyle: soon ? 'dashed' : 'solid',
        opacity: soon ? 0.92 : 1,
      })}>
      <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 6 }}>
        <View style={{ paddingTop: 1 }}>
          <Icon sf={ICON[id]} size={18 * s} color={c.link} />
        </View>
        <Text style={[Type.subheadline, { color: c.text, fontWeight: '700', flexShrink: 1 }]}>{title}</Text>
      </View>
      <Text style={[Type.caption1, { color: c.textSecondary }]}>{sub}</Text>
      {soon ? (
        <View style={{ alignSelf: 'flex-start', paddingHorizontal: 8, paddingVertical: 3, borderRadius: Radius.pill, backgroundColor: c.accentSoft }}>
          <Text style={[Type.caption2, { color: c.accent }]}>{t('how.soon')}</Text>
        </View>
      ) : null}
    </Pressable>
  );
}

/** A labeled box holding other parts. Its header is a button too. */
function Box({ id, onOpen, children }: { id: PartId; onOpen: (id: PartId) => void; children: ReactNode }) {
  const c = useTheme();
  const t = useT();
  const s = useScale();
  const title = t(`how.${id}T` as MessageKey);
  const sub = t(`how.${id}S` as MessageKey);
  return (
    <View style={{ borderRadius: Radius.lg, borderWidth: 1.5, borderColor: c.link, padding: 10 * s, gap: 8 * s, backgroundColor: c.accentSoft }}>
      <Pressable
        testID={`how-tile-${id}`}
        accessibilityRole="button"
        accessibilityLabel={`${title}. ${sub}.`}
        accessibilityHint={t('how.hint')}
        onPress={() => onOpen(id)}
        style={({ pressed }) => ({ minHeight: 44, justifyContent: 'center', gap: 2, opacity: pressed ? 0.6 : 1 })}>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
          <Icon sf={ICON[id]} size={20 * s} color={c.link} />
          <Text style={[Type.headline, { color: c.text, flexShrink: 1 }]}>{title}</Text>
        </View>
        <Text style={[Type.footnote, { color: c.textSecondary }]}>{sub}</Text>
      </Pressable>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 * s }}>{children}</View>
    </View>
  );
}

/** A dashed region (on the phone / off the phone). */
function Region({ title, sub, color, children }: { title: string; sub: string; color: string; children: ReactNode }) {
  const c = useTheme();
  const s = useScale();
  return (
    <View style={{ borderRadius: Radius.tile, borderWidth: 2, borderStyle: 'dashed', borderColor: color, padding: 12 * s, gap: 8 * s }}>
      <View>
        <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
          {title}
        </Text>
        <Text style={[Type.footnote, { color, fontWeight: '600' }]}>{sub}</Text>
      </View>
      {children}
    </View>
  );
}

/** One column of the top row: input ↓ step. */
function Flow({ top, bottom, onOpen }: { top: PartId; bottom: PartId; onOpen: (id: PartId) => void }) {
  const c = useTheme();
  const s = useScale();
  return (
    <View style={{ flexGrow: 1, flexBasis: 140 * s, minWidth: 140 * s }}>
      <Tile id={top} onOpen={onOpen} />
      <Arrow sf={['arrow.down']} color={c.link} />
      <Tile id={bottom} onOpen={onOpen} />
    </View>
  );
}

export function HowItWorksDiagram() {
  const c = useTheme();
  const t = useT();
  const s = useScale();
  const reduceMotion = useReduceMotion();
  const [open, setOpen] = useState<PartId | null>(null);
  const two = ['arrow.up', 'arrow.down'];

  return (
    <View style={{ gap: 12 * s }}>
      {/* Text alternative for the whole diagram (VoiceOver reads it before the parts). */}
      <Text accessibilityLabel={t('how.summary')} style={[Type.subheadline, { color: c.textSecondary }]}>
        {t('how.intro')}
      </Text>

      <Region title={t('how.phoneTitle')} sub={t('how.phoneSub')} color={c.link}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 * s }}>
          <Flow top="data" bottom="readers" onOpen={setOpen} />
          <Flow top="question" bottom="answers" onOpen={setOpen} />
        </View>
        <Arrow sf={two} color={c.link} />
        <Box id="pg" onOpen={setOpen}>
          <Tile id="plugin" onOpen={setOpen} compact />
          <Tile id="engine" onOpen={setOpen} compact />
          <Tile id="views" onOpen={setOpen} compact />
          <Tile id="learn" onOpen={setOpen} compact />
        </Box>
        <Arrow sf={two} color={c.link} />
        <Box id="db" onOpen={setOpen}>
          <Tile id="records" onOpen={setOpen} compact />
          <Tile id="tables" onOpen={setOpen} compact />
          <Tile id="words" onOpen={setOpen} compact />
          <Tile id="vectors" onOpen={setOpen} compact />
        </Box>
      </Region>

      <Arrow sf={['arrow.up']} color={c.humanText} label={t('how.intoLearn')} />

      <Region title={t('how.offTitle')} sub={t('how.offSub')} color={c.humanText}>
        <Tile id="synthea" onOpen={setOpen} />
        <Arrow sf={['arrow.down']} color={c.humanText} />
        <Tile id="gpu" onOpen={setOpen} />
        <Arrow sf={['arrow.down']} color={c.humanText} />
        <Tile id="model" onOpen={setOpen} />
      </Region>

      <Modal
        visible={open !== null}
        transparent
        animationType={reduceMotion ? 'none' : 'fade'}
        onRequestClose={() => setOpen(null)}
        statusBarTranslucent>
        <Pressable
          accessible={false}
          onPress={() => setOpen(null)}
          style={{ flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' }}>
          {open ? (
            <Pressable
              accessible={false}
              onPress={() => {}}
              accessibilityViewIsModal
              testID="how-sheet"
              style={{ backgroundColor: c.glassFillOpaque, borderTopLeftRadius: Radius.sheet, borderTopRightRadius: Radius.sheet, padding: 20, paddingBottom: 36, gap: 12, maxHeight: '85%' }}>
              <ScrollView contentContainerStyle={{ gap: 12 }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Icon sf={ICON[open]} size={24} color={c.link} />
                  <Text accessibilityRole="header" style={[Type.title3, { color: c.text, flexShrink: 1 }]}>
                    {t(`how.${open}T` as MessageKey)}
                  </Text>
                </View>
                {SOON.has(open) ? (
                  <View style={{ alignSelf: 'flex-start', paddingHorizontal: 10, paddingVertical: 4, borderRadius: Radius.pill, backgroundColor: c.accentSoft }}>
                    <Text style={[Type.footnote, { color: c.accent, fontWeight: '600' }]}>{t('how.soon')}</Text>
                  </View>
                ) : null}
                <Text style={[Type.body, { color: c.text }]}>{t(`how.${open}B` as MessageKey)}</Text>
              </ScrollView>
              <GlassButton title={t('how.close')} variant="glass" onPress={() => setOpen(null)} testID="how-sheet-close" />
            </Pressable>
          ) : null}
        </Pressable>
      </Modal>
    </View>
  );
}

/** The "What stays private" list under the diagram. */
export function HowPrivateList() {
  const c = useTheme();
  const t = useT();
  const items: { sf: string; key: MessageKey }[] = [
    { sf: 'iphone', key: 'how.priv1' },
    { sf: 'lock.fill', key: 'how.priv2' },
    { sf: 'checkmark.shield', key: 'how.priv3' },
  ];
  return (
    <View style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={[Type.title3, { color: c.text }]}>
        {t('how.privateTitle')}
      </Text>
      {items.map((i) => (
        <View key={i.key} style={{ flexDirection: 'row', gap: 10, alignItems: 'flex-start' }}>
          <Icon sf={i.sf} size={20} color={c.link} />
          <Text style={[Type.callout, { color: c.text, flex: 1 }]}>{t(i.key)}</Text>
        </View>
      ))}
    </View>
  );
}
