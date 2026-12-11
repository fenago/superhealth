import contentJson from '@/data/content.json';
import formJson from '@/data/form.json';

export type Run = { t: string; b?: 1; i?: 1; href?: string; pill?: string };
export type Tr = { es?: Run[]; ht?: Run[] };
export type Text = { runs: Run[]; tr?: Tr };

export type Block =
  | { k: 'h'; level: number; runs: Run[]; tr?: Tr; id?: string }
  | { k: 'p'; runs: Run[]; tr?: Tr; cls?: string; id?: string }
  | { k: 'pre'; text: string; id?: string }
  | { k: 'list'; ordered: boolean; items: { runs: Run[]; tr?: Tr; children?: Block[] }[]; id?: string }
  | { k: 'details'; id?: string; title: Run[]; sub?: Text; tr?: Tr; open?: boolean; children: Block[] }
  | { k: 'dl'; rows: { dt?: Text; dd: Text }[]; id?: string }
  | { k: 'table'; head: Text[]; rows: Text[][]; id?: string }
  | { k: 'contact'; title: string; lines: Text[]; id?: string }
  | { k: 'box'; kind: string; id?: string; children: Block[] };

export type Section = {
  id: string;
  title: string;
  titleTr?: Tr;
  sub: string;
  subTr?: Tr;
  translated: boolean;
  blocks: Block[];
};

type Content = {
  home: {
    title: string;
    lede: Text;
    stamp: string;
    howto: Block[];
    note: Text;
    help: Block[];
  };
  sections: Section[];
  ui: Record<string, unknown>;
};

export const content = contentJson as unknown as Content;
export const sections = content.sections;

export type FormGroup = {
  id: string;
  title: string;
  tr?: { es?: string; ht?: string };
  note?: string;
  checks: { id: string; label: string; tr?: { es?: string; ht?: string } }[];
  labs?: { ids: string[]; name: string; unit: string }[];
};
export const form = formJson as unknown as { groups: FormGroup[]; intro: string };

/** Sections shown in the Guide tab (the builder and full list have their own tabs). */
export const GUIDE_IDS = sections.map((s) => s.id).filter((id) => id !== 'list' && id !== 'about' && id !== 'sources');

export function getSection(id: string) {
  return sections.find((s) => s.id === id);
}

/** Map every anchor id in the content to the section it lives in, for "#id" links. */
const anchorIndex: Record<string, string> = {};
function walk(sectionId: string, blocks: Block[]) {
  for (const b of blocks) {
    if (b.id && !anchorIndex[b.id]) anchorIndex[b.id] = sectionId;
    if ('children' in b && b.children) walk(sectionId, b.children);
    if (b.k === 'list') b.items.forEach((it) => it.children && walk(sectionId, it.children));
  }
}
sections.forEach((s) => {
  anchorIndex[s.id] = s.id;
  walk(s.id, s.blocks);
});

/** Resolve an in-page link like "#sugar" or "#terms" to an app route. */
export function routeForAnchor(href: string): string | null {
  const id = href.replace(/^#/, '');
  if (id === 'build') return '/build';
  if (id === 'list') return '/guide/full-list';
  if (id === 'help') return '/';
  if (id.startsWith('sys-')) return '/guide/systems';
  const sec = anchorIndex[id];
  if (!sec) return null;
  if (sec === 'about' || sec === 'sources') return `/more/${sec}`;
  return `/guide/${sec}`;
}

/** Plain text of runs, for search. */
export const plain = (runs: Run[] | undefined) => (runs ?? []).map((r) => r.t).join('');

export function blocksText(blocks: Block[]): string {
  const out: string[] = [];
  for (const b of blocks) {
    switch (b.k) {
      case 'h':
      case 'p':
        out.push(plain(b.runs));
        break;
      case 'pre':
        out.push(b.text);
        break;
      case 'list':
        b.items.forEach((it) => {
          out.push(plain(it.runs));
          if (it.children) out.push(blocksText(it.children));
        });
        break;
      case 'details':
        out.push(plain(b.title), plain(b.sub?.runs), blocksText(b.children));
        break;
      case 'dl':
        b.rows.forEach((r) => out.push(plain(r.dt?.runs), plain(r.dd.runs)));
        break;
      case 'table':
        b.rows.forEach((r) => r.forEach((c) => out.push(plain(c.runs))));
        break;
      case 'contact':
        out.push(b.title, ...b.lines.map((l) => plain(l.runs)));
        break;
      case 'box':
        out.push(blocksText(b.children));
        break;
    }
  }
  return out.join('\n');
}
