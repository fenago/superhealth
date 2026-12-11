import { Stack, useLocalSearchParams } from 'expo-router';

import { Blocks } from '@/components/blocks';
import { Muted, Screen } from '@/components/ui';
import { getSection, type Block } from '@/lib/content';

function findDetails(blocks: Block[], id: string): Extract<Block, { k: 'details' }> | undefined {
  for (const b of blocks) {
    if (b.k === 'details' && b.id === id) return b;
    if ('children' in b && b.children) {
      const f = findDetails(b.children, id);
      if (f) return f;
    }
  }
}

/** About, Sources and Terms (Terms lives inside About in the artifact). */
export default function MoreSection() {
  const { id } = useLocalSearchParams<{ id: string }>();
  if (id === 'terms') {
    const d = findDetails(getSection('about')!.blocks, 'terms');
    return (
      <Screen noTopInset>
        <Stack.Screen options={{ title: 'Terms of use' }} />
        {d ? <Blocks blocks={d.children} /> : null}
      </Screen>
    );
  }
  const s = getSection(id);
  if (!s) return <Screen noTopInset><Muted>Not found.</Muted></Screen>;
  const blocks = id === 'about' ? s.blocks.filter((b) => b.k !== 'details') : s.blocks;
  return (
    <Screen noTopInset>
      <Stack.Screen options={{ title: s.title }} />
      <Muted style={{ fontSize: 15 }}>{s.sub}</Muted>
      <Blocks blocks={blocks} />
    </Screen>
  );
}
