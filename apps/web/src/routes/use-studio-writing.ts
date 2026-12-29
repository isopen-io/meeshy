import { useCallback, useMemo, useRef, type RefObject } from 'react';

import { STORY_LIMITS, storyTextLength } from '@meeshy/shared/utils/story-limits';

import { parseCanvasDocument } from '@/lib/canvas/document';
import { resolveSceneText } from '@/lib/canvas/text';
import { composeStoryCanvas } from '@/lib/stories/story-document';
import { withText, type StudioDraft } from '@/lib/stories/studio';
import type { StudioPage } from '@/lib/stories/studio-page';
import { isWrittenLayer } from '@/lib/stories/studio-text';
import { studioWritingStyle } from '@/lib/stories/studio-writing';
import { useStudioTextBox } from '@/routes/use-studio-text-box';

/**
 * **CE QUE LA SAISIE DE LA SCÈNE ÉCRIT** (#8515, #8517) — le texte qu'elle
 * vise, l'invite, la boîte et l'encre qu'elle prend, et le moment où une
 * saisie est FINIE. Extrait de `story-compose.tsx` (cohésion, #10988).
 */
export function useStudioWriting({
  page,
  edit,
  stageRef,
  onLengthReached,
  onFinished,
}: {
  readonly page: StudioPage;
  readonly edit: (change: (current: StudioDraft) => StudioDraft, key?: string | null) => void;
  readonly stageRef: RefObject<HTMLDivElement | null>;
  /** Le texte vient d'atteindre sa borne, ou d'en redescendre. */
  readonly onLengthReached: (reached: boolean) => void;
  /** Une saisie qui a CHANGÉ le texte `id` est finie (#26804). */
  readonly onFinished: (id: string) => void;
}) {
  const selectedLayer = page.texts.find((layer) => layer.id === page.selected) ?? null;
  /** L'INVITE À ÉCRIRE (#8515) — le texte sélectionné, sinon le premier texte
   * VIDE de la page ; la saisie la cible et le doigt l'ouvre. Sans texte vide
   * ni sélection, elle ne s'affiche que sur une page sans aucun texte écrit :
   * la toucher y pose un texte neuf. */
  // Un MÉDIA ou un LIEN sélectionné n'est pas un texte : aucune invite peinte dessus (#8517, #26804).
  const elsewhere = page.selected !== null && (selectedLayer === null || selectedLayer.link !== undefined);
  const inviteLayer = elsewhere ? null : (selectedLayer ?? page.texts.find((layer) => layer.text.trim() === '') ?? null);
  const inviteShown = !elsewhere && (inviteLayer !== null || !page.texts.some(isWrittenLayer));

  /** Le texte en cours de frappe, tel qu'il était AVANT elle. */
  const typing = useRef<{ readonly id: string; readonly before: string } | null>(null);
  const written = useRef(page.texts);
  written.current = page.texts;
  const finished = useRef(onFinished);
  finished.current = onFinished;

  const onText = (value: string) => {
    if (inviteLayer === null) return;
    const { id, text } = inviteLayer;
    if (typing.current?.id !== id) typing.current = { id, before: text };
    edit((current) => withText(current, id, value), `text:${id}`);
    // `withText` coupe le texte à la borne, comptée en caractères AFFICHÉS : l'auteur doit savoir POURQUOI.
    onLengthReached(storyTextLength(value) >= STORY_LIMITS.maxTextCharacters);
  };

  const finish = useCallback(() => {
    const last = typing.current;
    typing.current = null;
    if (last !== null && written.current.some((layer) => layer.id === last.id && layer.text !== last.before)) finished.current(last.id);
  }, []);

  /** La saisie se DESSINE par le résolveur du player (`resolveSceneText`) :
   * même couleur, même taille relative à la largeur de la carte (`cqw`) que
   * le texte publié — jamais une taille de champ de formulaire. Elle suit le
   * style de l'objet qu'elle ÉCRIT, comme le texte qu'elle recouvre. */
  const appearance = useMemo(() => {
    if (inviteLayer === null) return null;
    const probe = parseCanvasDocument(composeStoryCanvas({ texts: [{ ...inviteLayer, text: '·' }] }))?.scenes[0]?.objects.find((object) => object.kind === 'text');
    return probe === undefined ? null : resolveSceneText({ object: probe, preferredLanguages: [inviteLayer.language] });
  }, [inviteLayer]);
  const { textBox, remeasureText } = useStudioTextBox({ stageRef, selectedId: inviteLayer?.id ?? null, texts: page.texts, textAppearance: appearance });
  const geometry = inviteLayer !== null && appearance !== null ? studioWritingStyle({ layer: inviteLayer, widthFraction: appearance.widthFraction, box: textBox }) : null;
  /** Ce qui est écrit sur la scène — l'adresse d'un lien posé n'en est pas (sa forme la montre déjà). */
  const sceneText = useMemo(() => page.texts.filter(isWrittenLayer).map((layer) => layer.text).join('\n'), [page.texts]);

  return { selectedLayer, inviteLayer, inviteShown, onText, finish, geometry, remeasureText, sceneText };
}
