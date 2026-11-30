/**
 * LES COULEURS DES 14 PALETTES D'IMAGER (#21166), dans l'ordre de la graine
 * (`PUBLICATION_VISUAL_PALETTES`).
 *
 * Jumelle déclarée de `CARD_PALETTES` (`apps/web/src/lib/export/message-card-templates.ts`)
 * et de `MessageCardPaletteID` (`MeeshySDK/MessageCard/MessageCardTemplates.swift`) :
 * `__tests__/publication-visual-palettes.test.ts` lit les deux sources et
 * rougit dès qu'une teinte diverge. Android et la passerelle (image d'aperçu)
 * lisent `fixtures/publication-visual-palettes.json`, régénéré depuis cette
 * table, plutôt que de la recopier.
 *
 * Seul ce que le visuel d'une publication peint y figure : le dégradé du fond
 * (arrêts `[position 0…1, #RRGGBB]`, à 160°), la lueur (`rgba(...)` posée en
 * haut à droite, ou `null`), l'encre du texte et l'accent du décor.
 */
import type { PublicationVisualPalette } from './publication-visual-seed.js';

export type PublicationVisualPaletteColors = {
  readonly id: PublicationVisualPalette;
  readonly name: string;
  readonly scheme: 'dark' | 'light';
  readonly background: readonly (readonly [offset: number, color: string])[];
  readonly glow: string | null;
  readonly ink: string;
  readonly accent: string;
};

const WHITE = '#FFFFFF';

export const PUBLICATION_VISUAL_PALETTE_COLORS: readonly PublicationVisualPaletteColors[] = [
  { id: 'aurore', name: 'Aurore', scheme: 'dark', background: [[0, '#1B1340'], [0.55, '#2A1B5C'], [1, '#0E0A24']], glow: 'rgba(236, 72, 153, 0.28)', ink: WHITE, accent: '#A78BFA' },
  { id: 'minuit', name: 'Minuit', scheme: 'dark', background: [[0, '#0B1020'], [1, '#111827']], glow: 'rgba(59, 130, 246, 0.22)', ink: WHITE, accent: '#60A5FA' },
  { id: 'lagon', name: 'Lagon', scheme: 'dark', background: [[0, '#042F2E'], [1, '#0F766E']], glow: 'rgba(45, 212, 191, 0.25)', ink: WHITE, accent: '#5EEAD4' },
  { id: 'braise', name: 'Braise', scheme: 'dark', background: [[0, '#1C0A05'], [0.6, '#431407'], [1, '#7C2D12']], glow: 'rgba(251, 146, 60, 0.3)', ink: WHITE, accent: '#FB923C' },
  { id: 'foret', name: 'Forêt', scheme: 'dark', background: [[0, '#052E16'], [1, '#14532D']], glow: 'rgba(132, 204, 22, 0.2)', ink: WHITE, accent: '#A3E635' },
  { id: 'velours', name: 'Velours', scheme: 'dark', background: [[0, '#3B0764'], [1, '#701A75']], glow: 'rgba(244, 114, 182, 0.3)', ink: WHITE, accent: '#F0ABFC' },
  { id: 'ardoise', name: 'Ardoise', scheme: 'dark', background: [[0, '#18181B'], [1, '#27272A']], glow: null, ink: WHITE, accent: '#E4E4E7' },
  { id: 'editorial', name: 'Éditorial', scheme: 'light', background: [[0, '#FBF8F1'], [1, '#F1EADB']], glow: null, ink: '#1C1917', accent: '#1C1917' },
  { id: 'manuscrit', name: 'Manuscrit', scheme: 'light', background: [[0, '#FFF4E0'], [1, '#FDE2C3']], glow: 'rgba(251, 146, 60, 0.22)', ink: '#3B2314', accent: '#EA580C' },
  { id: 'neige', name: 'Neige', scheme: 'light', background: [[0, '#FFFFFF'], [1, '#F1F5F9']], glow: null, ink: '#0F172A', accent: '#6366F1' },
  { id: 'peche', name: 'Pêche', scheme: 'light', background: [[0, '#FFE4E6'], [1, '#FECDD3']], glow: 'rgba(255, 255, 255, 0.5)', ink: '#4C0519', accent: '#E11D48' },
  { id: 'menthe', name: 'Menthe', scheme: 'light', background: [[0, '#ECFDF5'], [1, '#D1FAE5']], glow: null, ink: '#064E3B', accent: '#10B981' },
  { id: 'citron', name: 'Citron', scheme: 'light', background: [[0, '#FEFCE8'], [1, '#FEF08A']], glow: null, ink: '#422006', accent: '#CA8A04' },
  { id: 'lavande', name: 'Lavande', scheme: 'light', background: [[0, '#F5F3FF'], [1, '#DDD6FE']], glow: 'rgba(255, 255, 255, 0.45)', ink: '#2E1065', accent: '#7C3AED' },
];
