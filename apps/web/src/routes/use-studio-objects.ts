import { createElement, useState } from 'react';

import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { withTextDuplicated, withTextLayer, withTextMoved, withVisualPose, withoutText, type StudioDraft } from '@/lib/stories/studio';
import { studioInlineSectionResolved, studioInlineSectionTapped, studioInlineSections, type StudioInlineSection } from '@/lib/stories/studio-inline-edit';
import type { StudioPage } from '@/lib/stories/studio-page';
import { clampPose, type StudioPose } from '@/lib/stories/studio-pose';
import type { StudioObjectActionId } from '@/lib/stories/studio-scene-columns';
import { studioOverlayBackgroundAction } from '@/lib/stories/studio-scene-menu';
import type { StudioObjectAction } from '@/routes/story-compose-object-menu';
import { ObjectActionMark } from '@/routes/story-compose-scene-marks';

/** Une action d'objet NOMMÉE — la colonne droite la range par son `id`. */
export type StudioSceneObjectAction = StudioObjectAction & { readonly id: StudioObjectActionId };

const ACTION_LABELS = {
  edit: 'story.studio.object.edit',
  raise: 'story.studio.object.raise',
  lower: 'story.studio.object.lower',
  duplicate: 'story.studio.object.duplicate',
  'set-background': 'story.studio.object.setBackground',
  'replace-background': 'story.studio.object.replaceBackground',
  remove: 'story.studio.object.remove',
} as const satisfies Record<Exclude<StudioObjectActionId, 'restyle'>, InterfaceCatalogKey>;

/** Ce qu'un lien et une mention ont de plus qu'un texte (`use-studio-pieces.tsx`). */
export type StudioObjectPieces = {
  readonly isLink: (id: string) => boolean;
  /** « Changer de style » — `null` pour un objet qui n'a qu'une forme. */
  readonly restyleLabel: (id: string) => string | null;
  readonly restyle: (id: string) => void;
  readonly editLink: (id: string) => void;
};

/**
 * **LES OBJETS DE LA SCÈNE, CÔTÉ ÉCRAN** (lot 6, directive porteur 2026-09-27
 * soir) — ce que la sélection silencieuse touche, l'objet en ÉDITION (sa
 * plaque de verre en bas), le menu d'un objet (appui long, clic droit) et ses
 * actions. Extrait de `story-compose.tsx` (budget de taille).
 */
export function useStudioObjects({
  page,
  lang,
  edit,
  select,
  removeOverlay,
  overlayToBackground,
  closeFrame,
  onLeaveEmptyText,
  onLeaveText,
  pieces,
}: {
  readonly page: StudioPage;
  readonly lang: InterfaceLanguage;
  readonly edit: (change: (current: StudioDraft) => StudioDraft, key?: string | null) => void;
  readonly select: (id: string) => void;
  readonly removeOverlay: () => void;
  /** « Mettre en fond » / « Remplacer le fond » (#8716) — le calque devient le
   * fond ; l'ancien part, et ses montées en vol avec lui. */
  readonly overlayToBackground: () => void;
  readonly closeFrame: () => void;
  /** **Une saisie fermée VIDE ne laisse rien** (#9140, jumelle de
   * `ComposerTextSceneDoor.returnsToDocument`, #9137) : le texte qu'on quitte
   * sans rien y avoir écrit est retiré — « T+ » ne pile pas de textes vides. */
  readonly onLeaveEmptyText: (id: string) => void;
  /** Une saisie fermée sur un texte ÉCRIT (#26804) : il est peut-être un lien. */
  readonly onLeaveText: (id: string) => void;
  readonly pieces: StudioObjectPieces;
}) {
  /** L'OBJET EN ÉDITION (double-tap ou « Modifier ») et le sous-outil dont les
   * options sont ouvertes à droite (#9140) — `null` : la scène se règle à la
   * main. */
  const [edited, setEdited] = useState<{ readonly id: string; readonly open: StudioInlineSection | null } | null>(null);
  const editingId = edited?.id ?? null;
  /** Le menu d'un objet — son objet et le point où il s'ouvre. */
  const [objectMenu, setObjectMenu] = useState<{ readonly id: string; readonly point: { readonly x: number; readonly y: number } } | null>(null);

  /** Les objets SAISISSABLES — un texte écrit, le calque. */
  const stageObjects = [
    ...page.texts.filter((layer) => layer.text.trim() !== '').map((layer) => ({ id: layer.id, pose: layer.pose })),
    ...(page.overlay !== null ? [{ id: 'overlay', pose: page.overlay.pose }] : []),
  ];
  /** Une édition dont l'objet a disparu (retiré, annulé) se referme seule. */
  const editing =
    editingId !== null && (editingId === 'overlay' ? page.overlay !== null : page.texts.some((layer) => layer.id === editingId)) ? editingId : null;
  const sections = editing === null ? [] : studioInlineSections({ family: editing === 'overlay' ? 'overlay' : 'text' });
  const openSection = editing === null ? null : studioInlineSectionResolved(edited?.open ?? null, sections);

  /** LE SITE UNIQUE où une édition se referme ou change d'objet. */
  const setEditingId = (id: string | null) => {
    const left = editing === null ? undefined : page.texts.find((layer) => layer.id === editing);
    if (left !== undefined && left.id !== id) (left.text.trim() === '' ? onLeaveEmptyText : onLeaveText)(left.id);
    setEdited((current) => (id === null ? null : current?.id === id ? current : { id, open: null }));
  };
  const tapSection = (section: StudioInlineSection) =>
    setEdited((current) => (current === null ? current : { id: current.id, open: studioInlineSectionTapped(section, openSection) }));
  const closeSection = () => setEdited((current) => (current === null ? current : { id: current.id, open: null }));

  const startEditing = (id: string) => {
    select(id);
    closeFrame();
    setEditingId(pieces.isLink(id) ? null : id);
    if (pieces.isLink(id)) pieces.editLink(id);
  };

  const commitPoseOf = (id: string, pose: StudioPose) =>
    edit((current) => (id === 'overlay' ? withVisualPose(current, 'overlay', pose) : withTextLayer(current, id, (layer) => ({ ...layer, pose: clampPose(pose) }))));

  /** Seules les actions qui ont un EFFET : pas de « Monter » au sommet, pas
   * de « Dupliquer » pour le calque (une scène n'en porte qu'un). Aucun
   * « Sortir de la scène » (#8515) : il SUPPRIMAIT le média, et iOS ne le sert
   * pas (`ComposerHostRules.swift`, `leaveScene` : ce que devient un objet
   * sorti n'est tranché nulle part) — retirer se dit « Retirer ». */
  const labelled = (id: StudioObjectActionId, label: string, onSelect: () => void): StudioSceneObjectAction => ({
    id,
    label,
    glyph: createElement(ObjectActionMark, { action: id }),
    ...(id === 'remove' ? { destructive: true } : {}),
    onSelect,
  });
  const action = (id: keyof typeof ACTION_LABELS, onSelect: () => void) => labelled(id, translate(lang, ACTION_LABELS[id]), onSelect);
  const objectActions = (id: string): readonly StudioSceneObjectAction[] => {
    if (id === 'overlay') {
      return [
        action('edit', () => startEditing('overlay')),
        action(studioOverlayBackgroundAction({ hasBackground: page.background !== null }), overlayToBackground),
        action('remove', removeOverlay),
      ];
    }
    const index = page.texts.findIndex((layer) => layer.id === id);
    const restyle = pieces.restyleLabel(id);
    return [
      ...(restyle === null ? [] : [labelled('restyle', restyle, () => pieces.restyle(id))]),
      ...(index < page.texts.length - 1 ? [action('raise', () => edit((current) => withTextMoved(current, id, 1)))] : []),
      ...(index > 0 ? [action('lower', () => edit((current) => withTextMoved(current, id, -1)))] : []),
      action('duplicate', () => edit((current) => withTextDuplicated(current, id))),
      action('edit', () => startEditing(id)),
      action('remove', () => edit((current) => withoutText(current, id))),
    ];
  };

  return { stageObjects, editing, sections, openSection, tapSection, closeSection, setEditingId, objectMenu, setObjectMenu, startEditing, commitPoseOf, objectActions };
}
