import type { CSSProperties, ReactNode } from 'react';

import { MeeshyAnchoredSheetFace, type MeeshyAnchoredSheetFaceProps } from '../meeshy-anchored-sheet';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';
import { Scene } from './k01';

export const entryK15 = kitCatalogEntry({
  key: 'K15',
  name: 'MeeshyAnchoredSheet',
  states: [
    kitCatalogState({ id: 'courte', boardView: 'R11', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'mi-hauteur', boardView: 'A11', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'haute', boardView: 'A16', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'valider', boardView: 'A15', backdrop: 'media', isTouchable: true }),
    kitCatalogState({ id: 'sans-titre', backdrop: 'media' }),
    kitCatalogState({ id: 'sans-poignee', backdrop: 'media' }),
    kitCatalogState({ id: 'crans', backdrop: 'media' }),
    kitCatalogState({ id: 'theme', backdrop: 'light' }),
    kitCatalogState({ id: 'voile', backdrop: 'media' }),
    kitCatalogState({ id: 'large', backdrop: 'media' }),
  ],
});

const WINDOW_HEIGHT = 560;
const TITLES = ['Sondage', 'Position', 'Lien', 'Minuteur'];

const Rows = ({ titles }: { readonly titles: readonly string[] }) => (
  <ul>
    {titles.map((title) => (
      <li key={title} style={{ display: 'flex', alignItems: 'center', minHeight: 'var(--target-min)', paddingInline: 'var(--ios-space-lg)' }}>
        {title}
      </li>
    ))}
  </ul>
);

const Grid = () => (
  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 'var(--ios-space-sm)', paddingInline: 'var(--ios-space-lg)' }}>
    {Array.from({ length: 16 }, (_, index) => (
      <span key={index} style={{ aspectRatio: '1', borderRadius: 'var(--ios-radius-md)', background: 'color-mix(in srgb, currentColor 14%, transparent)' }} />
    ))}
  </div>
);

const OK = (
  <button type="button" style={{ minBlockSize: 'var(--target-min)', minInlineSize: 'var(--target-min)', paddingInline: 'var(--ios-space-lg)', borderRadius: 'var(--radius-pill)', background: 'var(--ios-on-media)', color: 'var(--ios-indigo-950)', fontWeight: 600 }}>
    OK
  </button>
);

const DARK = { surface: 'dark', closeLabel: 'Fermer' } as const;
const PLUS = { ...DARK, title: 'Plus', children: <Rows titles={TITLES} /> } as const;

const SAMPLES: Readonly<Record<string, MeeshyAnchoredSheetFaceProps>> = {
  courte: PLUS,
  'mi-hauteur': { ...DARK, title: 'Stickers', height: { fraction: 0.5 }, children: <Grid /> },
  haute: { ...DARK, title: 'Lieu', height: { fraction: 0.62 }, children: <Rows titles={[...TITLES, ...TITLES.map((title) => `${title} 2`)]} /> },
  valider: { ...DARK, title: 'pop-2024.m4a', height: { fraction: 0.5 }, trailing: OK, children: <Grid /> },
  'sans-titre': { ...DARK, accessibilityLabel: 'Options', children: <Rows titles={TITLES} /> },
  'sans-poignee': { ...PLUS, showsHandle: false },
  crans: { ...DARK, title: 'Stickers', height: { detents: [0.3], handleLabel: 'Hauteur de la feuille' }, children: <Grid /> },
  theme: { ...PLUS, surface: 'theme' },
  voile: { ...PLUS, scrim: true },
  large: PLUS,
};

export const contentK15 = (state: MeeshyKitCatalogState): ReactNode => {
  const sample = SAMPLES[state.id];
  if (sample === undefined) return null;
  const pane: CSSProperties = {
    position: 'relative',
    display: 'flex',
    flexDirection: 'column',
    justifyContent: 'flex-end',
    width: state.id === 'large' ? 440 : 340,
    maxWidth: '100%',
    height: WINDOW_HEIGHT,
    overflow: 'hidden',
    ...(state.id === 'voile' ? { background: 'var(--color-veil)' } : {}),
  };
  return (
    <Scene state={state}>
      <div style={{ ...pane, '--kit-sheet-available': `${WINDOW_HEIGHT}px` } as CSSProperties}>
        <div style={state.id === 'large' ? { width: '100%', maxWidth: 320, marginInline: 'auto' } : {}}>
          <MeeshyAnchoredSheetFace {...sample} />
        </div>
      </div>
    </Scene>
  );
};
