import { useState, type CSSProperties, type ReactNode } from 'react';

import { MeeshyGlassButton, type MeeshyGlassButtonActivation, type MeeshyGlassButtonKind } from '../meeshy-glass-button';
import { MeeshyGlassPill, type MeeshyGlassPillPresence, type MeeshyGlassPillSize } from '../meeshy-glass-pill';
import { kitCatalogEntry, kitCatalogState, type MeeshyKitCatalogState } from '../meeshy-kit-catalog';
import type { MeeshyGlassTone } from '../meeshy-glass-tone';

import { Scene } from './k01';

export const entryK10 = kitCatalogEntry({
  key: 'K10',
  name: 'MeeshyGlassPill',
  states: [
    kitCatalogState({ id: 'repos-vide', boardView: 'R1', backdrop: 'dark' }),
    kitCatalogState({ id: 'repos', boardView: 'R2', backdrop: 'media' }),
    kitCatalogState({ id: 'ouvert', boardView: 'R3', backdrop: 'media' }),
    kitCatalogState({ id: 'clair', boardView: 'R13', backdrop: 'light' }),
    kitCatalogState({ id: 'en-cours', boardView: 'P1', backdrop: 'media' }),
    kitCatalogState({ id: 'objet', boardView: 'O1', backdrop: 'media' }),
    kitCatalogState({ id: 'texte', boardView: 'O14', backdrop: 'media' }),
    kitCatalogState({ id: 'retouche-video', boardView: 'C2', backdrop: 'media' }),
    kitCatalogState({ id: 'agrandie', boardView: 'S5', backdrop: 'media' }),
    kitCatalogState({ id: 'sans-rangee', boardView: 'R12', backdrop: 'media' }),
    kitCatalogState({ id: 'repartie', backdrop: 'media' }),
    kitCatalogState({ id: 'defilement', backdrop: 'media' }),
    kitCatalogState({ id: 'retrait', boardView: 'R4', backdrop: 'media' }),
  ],
});

const PATHS = {
  photo: 'M2.5 4.5h11v8h-11zM2.5 10l3-3 3 3 2-2 3 3M10.5 6.5h.01',
  text: 'M3 4h10M8 4v9M6 13h4',
  note: 'M6 12V4l6-1.5v8M6 12a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0zM12 10.5a1.5 1.5 0 11-3 0 1.5 1.5 0 013 0z',
  smile: 'M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM5.8 9.6c.5.9 1.3 1.4 2.2 1.4s1.7-.5 2.2-1.4M6 6.5h.01M10 6.5h.01',
  ellipsis: 'M3 8h.01M8 8h.01M13 8h.01',
  back: 'M10 3L5 8l5 5',
  swap: 'M3 5.5h9M9.5 3l2.5 2.5L9.5 8M13 10.5H4M6.5 8L4 10.5 6.5 13',
  flip: 'M8 2.5v11M5.5 5L2.5 8l3 3zM10.5 5l3 3-3 3z',
  timer: 'M8 4v4l2.5 1.5M8 2.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM6.5 1h3',
  palette: 'M8 2.5a5.5 5.5 0 100 11c1 0 1.5-.6 1.2-1.4-.3-.8.2-1.6 1.1-1.6h1a2.2 2.2 0 002.2-2.2C13.5 4.5 11 2.5 8 2.5zM5.5 8h.01M7 5.5h.01M10 5.5h.01',
  align: 'M3 4h10M3 7h6M3 10h10M3 13h6',
  fill: 'M3 4.5h10v7H3z',
  filters: 'M6 8a3 3 0 106 0 3 3 0 00-6 0zM2.5 6a3 3 0 106 0 3 3 0 00-6 0z',
  crop: 'M4.5 2v9.5H14M2 4.5h9.5V14',
  scissors: 'M4.5 5a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM4.5 14a1.5 1.5 0 100-3 1.5 1.5 0 000 3zM5.8 4L13 11.5M5.8 12L13 4.5',
  speaker: 'M2.5 6.5h2l3-2.5v8l-3-2.5h-2zM10 6a3 3 0 010 4M11.8 4.5a5.5 5.5 0 010 7',
  mic: 'M8 2.5a2 2 0 00-2 2v3.5a2 2 0 004 0V4.5a2 2 0 00-2-2zM4 7.5a4 4 0 008 0M8 11.5v2',
  phone: 'M2.5 10.5c3.5-3 8.5-3 11 0l-1.2 1.7-2.3-.9v-1.6c-1-.3-2-.3-3 0v1.6l-2.3.9z',
} as const;

type IconName = keyof typeof PATHS;

function Icon({ name }: { readonly name: IconName }) {
  return (
    <svg aria-hidden="true" width="1em" height="1em" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d={PATHS[name]} />
    </svg>
  );
}

type Tool = {
  readonly icon: IconName;
  readonly label: string;
  readonly kind?: MeeshyGlassButtonKind;
  readonly activation?: MeeshyGlassButtonActivation;
};

const TOOLS: readonly Tool[] = [
  { icon: 'photo', label: 'Ajouter une photo' },
  { icon: 'text', label: 'Ajouter du texte' },
  { icon: 'note', label: 'Ajouter un son' },
  { icon: 'smile', label: 'Ajouter un sticker' },
  { icon: 'ellipsis', label: 'Afficher les actions' },
];

const OPEN_MORE: Tool = { icon: 'ellipsis', label: 'Ranger les actions', activation: { expanded: true } };

const BACK: Tool = { icon: 'back', label: 'Retour', kind: 'soft' };

const MORE: Tool = { icon: 'ellipsis', label: 'Plus d’actions' };

const OBJECT_TOOLS: readonly Tool[] = [BACK, { icon: 'swap', label: 'Remplacer' }, { icon: 'flip', label: 'Miroir' }, { icon: 'timer', label: 'Temps' }, MORE];

const TEXT_TOOLS: readonly Tool[] = [BACK, { icon: 'text', label: 'Style du texte' }, { icon: 'palette', label: 'Couleur' }, { icon: 'align', label: 'Alignement' }, { icon: 'fill', label: 'Fond' }, MORE];

const VIDEO_TOOLS: readonly Tool[] = [
  BACK,
  { icon: 'filters', label: 'Looks' },
  { icon: 'crop', label: 'Recadrer' },
  { icon: 'scissors', label: 'Couper', activation: { selected: true } },
  { icon: 'speaker', label: 'Son' },
  { icon: 'timer', label: 'Vitesse' },
  MORE,
];

const CALL_TOOLS: readonly Tool[] = [
  { icon: 'ellipsis', label: 'Afficher les actions' },
  { icon: 'mic', label: 'Couper le micro' },
  { icon: 'speaker', label: 'Sortie audio' },
  { icon: 'phone', label: 'Raccrocher', kind: 'destructive' },
];

const row =
  (tools: readonly Tool[]) =>
  (size: MeeshyGlassPillSize): ReactNode =>
    tools.map((tool) => (
      <MeeshyGlassButton key={tool.label} label={tool.label} glyph={<Icon name={tool.icon} />} kind={tool.kind} size={size} activation={tool.activation} onPress={() => {}} />
    ));

const PRIMARY: CSSProperties = {
  display: 'inline-flex',
  alignItems: 'center',
  blockSize: 48,
  paddingInline: 'var(--ios-space-xl)',
  border: 0,
  borderRadius: 'var(--radius-pill)',
  background: 'var(--ios-on-media)',
  color: 'var(--ios-indigo-950)',
  fontWeight: 700,
  whiteSpace: 'nowrap',
};

const primaryAction = (title: string): ReactNode => (
  <button type="button" style={PRIMARY}>
    {title}
  </button>
);

const SWATCHES = ['var(--ios-indigo-500)', 'var(--ios-success)', 'var(--ios-error)', 'var(--ios-on-media)'] as const;

const SWATCH: CSSProperties = { display: 'block', inlineSize: 'var(--ios-space-xxl)', blockSize: 'var(--ios-space-xxl)', borderRadius: 'var(--radius-pill)' };

const panel = (
  <div style={{ display: 'grid', gap: 'var(--ios-space-sm)', padding: 'var(--ios-space-lg)', color: 'var(--ios-on-media)' }}>
    <span style={{ fontWeight: 600 }}>Couleur du texte</span>
    <span style={{ display: 'flex', gap: 'var(--ios-space-md)' }}>
      {SWATCHES.map((color) => (
        <span key={color} style={{ ...SWATCH, background: color }} />
      ))}
    </span>
  </div>
);

const PHONE = '22.875rem';
const NARROW = '18.5rem';

type Rest = { readonly tone?: MeeshyGlassTone; readonly tools: readonly Tool[]; readonly primary?: string; readonly label: string };

const rest = ({ tone, tools, primary, label }: Rest): ReactNode => (
  <MeeshyGlassPill label={label} tone={tone} primary={primary === undefined ? undefined : primaryAction(primary)}>
    {row(tools)}
  </MeeshyGlassPill>
);

const expanded = (presence: MeeshyGlassPillPresence): ReactNode => (
  <MeeshyGlassPill label="Options du texte" presence={presence} showsDivider above={panel}>
    {row(TEXT_TOOLS)}
  </MeeshyGlassPill>
);

function StowDemo() {
  const [presence, setPresence] = useState<MeeshyGlassPillPresence>('shown');
  return (
    <div style={{ display: 'grid', gap: 'var(--ios-space-md)', justifyItems: 'center' }}>
      <MeeshyGlassPill label="Pilule du composer" presence={presence} onRevive={() => setPresence('shown')}>
        {row(VIDEO_TOOLS)}
      </MeeshyGlassPill>
      <button type="button" data-kit-pill-stow-toggle="" onClick={() => setPresence(presence === 'stowed' ? 'shown' : 'stowed')} style={{ color: 'var(--ios-on-media)', minBlockSize: 44, paddingInline: 'var(--ios-space-lg)' }}>
        {presence === 'stowed' ? 'Rappeler' : 'Ranger'}
      </button>
    </div>
  );
}

const sample = (state: MeeshyKitCatalogState): ReactNode => {
  switch (state.id) {
    case 'repos-vide':
      return rest({ label: 'Pilule du composer', tone: 'plain', tools: [TOOLS[0] as Tool, TOOLS[1] as Tool, TOOLS[4] as Tool] });
    case 'repos':
      return rest({ label: 'Pilule du composer', tools: TOOLS.slice(0, 4), primary: 'Publier' });
    case 'ouvert':
      return rest({ label: 'Pilule du composer', tools: [...TOOLS.slice(0, 3), OPEN_MORE], primary: 'Publier' });
    case 'clair':
      return rest({ label: 'Pilule du composer', tone: 'onLight', tools: TOOLS.slice(0, 4), primary: 'Publier' });
    case 'en-cours':
      return rest({ label: 'Pilule du composer', tools: TOOLS.slice(0, 3), primary: 'Envoi 62 %' });
    case 'objet':
      return rest({ label: 'Outils du sticker', tools: OBJECT_TOOLS });
    case 'texte':
      return rest({ label: 'Outils du texte', tools: TEXT_TOOLS });
    case 'retouche-video':
    case 'defilement':
      return rest({ label: 'Outils de la vidéo', tools: VIDEO_TOOLS });
    case 'agrandie':
      return expanded('shown');
    case 'sans-rangee':
      return expanded('withoutRow');
    case 'repartie':
      return (
        <MeeshyGlassPill label="Commandes de l’appel" layout={{ spread: 440 }}>
          {row(CALL_TOOLS)}
        </MeeshyGlassPill>
      );
    case 'retrait':
      return <StowDemo />;
    default:
      return null;
  }
};

export const contentK10 = (state: MeeshyKitCatalogState): ReactNode => {
  const content = sample(state);
  if (content === null) return null;
  return (
    <Scene state={state}>
      <div style={{ inlineSize: `min(100%, ${state.id === 'defilement' ? NARROW : PHONE})`, marginInline: 'auto' }}>{content}</div>
    </Scene>
  );
};
