import type { CSSProperties, ReactNode } from 'react';

import { MeeshyEdgeRailRowFace, MeeshyEdgeRails, MEESHY_EDGE_RAILS_RECIPE, MEESHY_EDGE_RAIL_DIVIDER, meeshyEdgeRailEntryCustom, meeshyEdgeRailEntryItem, type MeeshyEdgeRailEntry, type MeeshyEdgeRailItem, type MeeshyEdgeRailSpec, type MeeshyEdgeRailsPresentation } from '../meeshy-edge-rails';
import { MeeshyGlassButtonFace } from '../meeshy-glass-button';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';
import { Scene } from './k01';

export const entryK12 = kitCatalogEntry({
  key: 'K12',
  name: 'MeeshyEdgeRails',
  states: [
    kitCatalogState({ id: 'compact', boardView: 'R3', backdrop: 'media' }),
    kitCatalogState({ id: 'compact-coller', boardView: 'R3', backdrop: 'media' }),
    kitCatalogState({ id: 'compact-actif', boardView: 'R3', backdrop: 'media' }),
    kitCatalogState({ id: 'compact-clair', backdrop: 'light' }),
    kitCatalogState({ id: 'viseur', boardView: 'A8', backdrop: 'media' }),
    kitCatalogState({ id: 'defile', backdrop: 'media' }),
    kitCatalogState({ id: 'libelle', boardView: 'I1', backdrop: 'dark' }),
    kitCatalogState({ id: 'libelle-etroit', boardView: 'I4', backdrop: 'dark' }),
    kitCatalogState({ id: 'libelle-serre', backdrop: 'dark' }),
    kitCatalogState({ id: 'selection', boardView: 'I2', backdrop: 'dark' }),
    kitCatalogState({ id: 'libelle-actif', backdrop: 'dark' }),
    kitCatalogState({ id: 'grise', boardView: 'I3', backdrop: 'dark' }),
    kitCatalogState({ id: 'presse', backdrop: 'dark' }),
  ],
});

const PATHS = {
  photo: 'M2.5 4h11v8h-11zM2.5 10.5l3-3 3 3 2-2 3 3',
  face: 'M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM5.8 9.5c.6 1 1.4 1.5 2.2 1.5s1.6-.5 2.2-1.5M6 6.5h.01M10 6.5h.01',
  music: 'M6 12V4l6-1.5v8M6 12a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zM12 10.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z',
  scribble: 'M3 11c2-4 3-4 4-1s2 3 3-1 2-3 3-1',
  palette: 'M8 2.5a5.5 5.5 0 100 11c1 0 1.4-.7 1-1.5s0-1.5 1-1.5H12a1.5 1.5 0 001.5-1.5A5.5 5.5 0 008 2.5zM5 8h.01M7 5.5h.01M10 5.5h.01',
  at: 'M10.5 8a2.5 2.5 0 11-5 0 2.5 2.5 0 015 0zM10.5 8v1a1.5 1.5 0 003 0V8a5.5 5.5 0 10-2 4.2',
  pin: 'M8 14s4.5-4 4.5-7.5a4.5 4.5 0 10-9 0C3.5 10 8 14 8 14zM8 8.2a1.7 1.7 0 100-3.4 1.7 1.7 0 000 3.4z',
  flip: 'M3 8a5 5 0 018.5-3.5L13 6M13 3v3h-3M13 8a5 5 0 01-8.5 3.5L3 10M3 13v-3h3',
  bolt: 'M9 2L4 9h4l-1 5 5-7H8z',
  timer: 'M8 4.5a5 5 0 100 10 5 5 0 000-10zM8 7v3l1.5 1M6.5 2h3',
  grid: 'M3 3h10v10H3zM3 6.3h10M3 9.7h10M6.3 3v10M9.7 3v10',
  duplicate: 'M5.5 5.5h7v7h-7zM3.5 10.5v-7h7',
  front: 'M8 2l5.5 3L8 8 2.5 5zM2.5 8L8 11l5.5-3M2.5 11L8 14l5.5-3',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5',
  undo: 'M6 4L3 7l3 3M3 7h6a4 4 0 010 8H7',
  redo: 'M10 4l3 3-3 3M13 7H7a4 4 0 000 8h2',
  play: 'M5 3l8 5-8 5z',
  stack: 'M3.5 6h9v7h-9zM5.5 4h5M7 2h2',
  ellipsis: 'M3 8h.01M8 8h.01M13 8h.01',
  circle: 'M8 3a5 5 0 100 10A5 5 0 008 3z',
  paste: 'M5 3h6v2H5zM4 4h8v9H4z',
} as const;

type IconName = keyof typeof PATHS;

const icon = (name: IconName): ReactNode => (
  <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
    <path d={PATHS[name]} />
  </svg>
);

const ICONS: Readonly<Record<IconName, ReactNode>> = Object.fromEntries((Object.keys(PATHS) as IconName[]).map((name) => [name, icon(name)])) as Readonly<Record<IconName, ReactNode>>;

const tool = (id: string, label: string, title: string, glyph: IconName | 'Aa', extra: Partial<MeeshyEdgeRailItem> = {}): MeeshyEdgeRailItem =>
  glyph === 'Aa' ? { id, label, title, glyph, ...extra } : { id, label, title, icon: ICONS[glyph], ...extra };

const TOOLS: readonly MeeshyEdgeRailItem[] = [
  tool('text', 'Ajouter un texte', 'Texte', 'Aa'),
  tool('media', 'Ajouter une photo ou une vidéo', 'Média', 'photo'),
  tool('sticker', 'Ajouter un sticker', 'Sticker', 'face'),
  tool('sound', 'Ajouter un son', 'Son', 'music'),
  tool('drawing', 'Dessiner', 'Dessin', 'scribble'),
  tool('background', 'Changer le fond', 'Fond', 'palette'),
  tool('mention', 'Mentionner quelqu’un', 'Mention', 'at'),
  tool('place', 'Ajouter un lieu', 'Lieu', 'pin'),
];

const entriesOf = (items: readonly MeeshyEdgeRailItem[]): readonly MeeshyEdgeRailEntry[] => items.map(meeshyEdgeRailEntryItem);

const addRail = (input: { readonly withPaste?: boolean; readonly litId?: string; readonly header?: string; readonly count?: number }): MeeshyEdgeRailSpec => ({
  name: 'Ce qu’on pose',
  ...(input.header === undefined ? {} : { header: input.header }),
  entries: [
    ...(input.withPaste === true ? [meeshyEdgeRailEntryCustom('paste')] : []),
    ...entriesOf(TOOLS.slice(0, input.count ?? 6).map((item) => (item.id === input.litId ? { ...item, isOn: true } : item))),
  ],
});

const LONG: MeeshyEdgeRailSpec = {
  name: 'Ce qu’on pose',
  entries: entriesOf(Array.from({ length: 14 }, (_, index) => tool(`tool-${index}`, `Outil ${index + 1}`, `Outil ${index + 1}`, 'circle'))),
};

const SCENE_RAIL: MeeshyEdgeRailSpec = {
  name: 'La scène et la publication',
  header: 'Scène',
  entries: entriesOf([tool('preview', 'Aperçu de la scène', 'Aperçu', 'play'), tool('slides', 'Les diapos de la scène', 'Diapos', 'stack'), tool('more', 'Plus d’options', 'Plus', 'ellipsis')]),
};

const VIEWFINDER: MeeshyEdgeRailSpec = {
  name: 'Le viseur',
  entries: [
    ...entriesOf([tool('flip', 'Retourner la caméra', 'Retourner', 'flip'), tool('flash', 'Flash', 'Flash', 'bolt')]),
    MEESHY_EDGE_RAIL_DIVIDER,
    ...entriesOf([tool('timer', 'Minuteur', 'Minuteur', 'timer'), tool('grid', 'Grille', 'Grille', 'grid')]),
  ],
};

const SELECTION: MeeshyEdgeRailSpec = {
  name: 'Sélection',
  header: 'Sélection',
  entries: entriesOf([
    tool('duplicate', 'Dupliquer l’objet', 'Dupliquer', 'duplicate'),
    tool('front', 'Mettre l’objet devant', 'Devant', 'front'),
    tool('remove', 'Retirer l’objet', 'Retirer', 'trash', { role: 'destructive' }),
  ]),
  foot: [tool('undo', 'Annuler', 'Annuler', 'undo'), tool('redo', 'Rétablir', 'Rétablir', 'redo')],
};

type Layout = { readonly edgeInset?: number; readonly leading: MeeshyEdgeRailSpec | null; readonly trailing: MeeshyEdgeRailSpec | null; readonly presentation: MeeshyEdgeRailsPresentation; readonly height: number };

const labeled = (width: 'regular' | 'narrow' | 'tight'): MeeshyEdgeRailsPresentation => ({ labeled: width });

const LABELED_ADD = addRail({ header: 'Ajouter', count: 8 });

const layoutOf = (id: string): Layout => {
  switch (id) {
    case 'compact-coller':
      return { leading: addRail({ withPaste: true }), trailing: SCENE_RAIL, presentation: 'compact', height: 400 };
    case 'compact-actif':
      return { leading: addRail({ litId: 'sticker' }), trailing: SCENE_RAIL, presentation: 'compact', height: 400 };
    case 'viseur':
      return { leading: null, trailing: VIEWFINDER, presentation: 'compact', height: 400 };
    case 'defile':
      return { leading: LONG, trailing: null, presentation: 'compact', height: 280 };
    case 'libelle':
      return { leading: LABELED_ADD, trailing: null, presentation: labeled('regular'), height: 470 };
    case 'libelle-etroit':
    case 'grise':
      return { leading: LABELED_ADD, trailing: SCENE_RAIL, presentation: labeled('narrow'), height: 470, edgeInset: 0 };
    case 'libelle-serre':
      return { leading: LABELED_ADD, trailing: SCENE_RAIL, presentation: labeled('tight'), height: 470, edgeInset: 0 };
    case 'selection':
      return { leading: null, trailing: SELECTION, presentation: labeled('regular'), height: 440 };
    case 'libelle-actif':
      return { leading: addRail({ header: 'Ajouter', litId: 'sound', count: 8 }), trailing: null, presentation: labeled('regular'), height: 470 };
    default:
      return { leading: addRail({}), trailing: SCENE_RAIL, presentation: 'compact', height: 400 };
  }
};

const FRAME: CSSProperties = { position: 'relative', inlineSize: 'min(340px, calc(100vw - 88px))' };

const PASTE = <MeeshyGlassButtonFace glyph={ICONS.paste} kind="active" />;

function PressedFaces() {
  const text = TOOLS[0] as MeeshyEdgeRailItem;
  const lit: MeeshyEdgeRailItem = { ...(TOOLS[3] as MeeshyEdgeRailItem), isOn: true };
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 'var(--ios-space-md)' }}>
      <MeeshyGlassButtonFace glyph="Aa" pressed />
      <div style={{ display: 'flex', flexDirection: 'column', gap: MEESHY_EDGE_RAILS_RECIPE.rowSpacing, inlineSize: MEESHY_EDGE_RAILS_RECIPE.widths.regular }}>
        <MeeshyEdgeRailRowFace item={text} pressed />
        <MeeshyEdgeRailRowFace item={lit} pressed />
        <MeeshyEdgeRailRowFace item={text} />
      </div>
    </div>
  );
}

export const contentK12 = (state: MeeshyKitCatalogState): ReactNode => {
  if (state.id === 'presse') {
    return (
      <Scene state={state}>
        <PressedFaces />
      </Scene>
    );
  }
  const layout = layoutOf(state.id);
  return (
    <Scene state={state}>
      <div style={{ ...FRAME, blockSize: layout.height }}>
        <MeeshyEdgeRails
          leading={layout.leading}
          trailing={layout.trailing}
          presentation={layout.presentation}
          {...(layout.edgeInset === undefined ? {} : { edgeInset: layout.edgeInset })}
          visibility={state.id === 'grise' ? 'dimmed' : 'shown'}
          {...(state.id === 'compact-clair' ? { tone: 'onLight' as const } : {})}
          custom={() => PASTE}
          onAction={() => {}}
        />
      </div>
    </Scene>
  );
};
