/**
 * CE QU'UNE STORY OU UN RÉEL MONTRE D'ABORD (#24427) — l'ordre de ses médias lu sur sa
 * PREMIÈRE scène.
 *
 * Une publication composée (canvas v3) range ses médias dans `PostMedia.order`, qui est
 * l'ordre de SÉLECTION de l'auteur, pas celui où il les a posés : une image choisie en
 * premier peut vivre dans la deuxième scène, et la piste son d'un réel précéder sa vidéo.
 * L'aperçu montre ce que le lecteur voit en ouvrant le lien — la première scène. Ses
 * médias passent donc devant, du fond (`bg`) au premier plan (`fg`), du premier entré au
 * dernier, puis du plus bas au plus haut ; les autres gardent leur ordre derrière eux.
 *
 * Un objet référence son média par `postMediaId`, sinon par l'alias `mediaId` (lus dans
 * cet ordre, `canvas-v3.ts`). Un canvas illisible, sans scène, ou qui désigne un média
 * que la ligne ne porte pas laisse l'ordre des médias tel quel.
 */

import { isCanvasV3OrNewer } from '../posts/storyEffectsV3';

const PLANE_RANK: Readonly<Record<string, number>> = { bg: 0, content: 1, fg: 2 };

type SceneObject = {
  readonly kind?: unknown;
  readonly plane?: unknown;
  readonly z?: unknown;
  readonly timing?: { readonly start?: unknown } | null;
  readonly payload?: Readonly<Record<string, unknown>> | null;
};

const records = (value: unknown): readonly SceneObject[] =>
  Array.isArray(value) ? value.filter((entry): entry is SceneObject => typeof entry === 'object' && entry !== null) : [];

const numberOr = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? value : fallback);

const referenceOf = (object: SceneObject): string | null => {
  const payload = object.payload ?? {};
  const reference = [payload['postMediaId'], payload['mediaId']].find((value): value is string => typeof value === 'string' && value.length > 0);
  return reference ?? null;
};

/** Les médias que la première scène pose, dans l'ordre où le lecteur les voit. */
export function firstSceneMediaIds(storyEffects: unknown): readonly string[] {
  if (!isCanvasV3OrNewer(storyEffects)) return [];
  const [scene] = records((storyEffects as { readonly scenes?: unknown }).scenes) as readonly { readonly objects?: unknown }[];
  return records(scene?.objects)
    .filter((object) => object.kind === 'media' && referenceOf(object) !== null)
    .map((object, index) => ({
      id: referenceOf(object) as string,
      plane: PLANE_RANK[typeof object.plane === 'string' ? object.plane : ''] ?? PLANE_RANK.content,
      start: numberOr(object.timing?.start, 0),
      z: numberOr(object.z, 0),
      index
    }))
    .sort((a, b) => a.plane - b.plane || a.start - b.start || a.z - b.z || a.index - b.index)
    .map((entry) => entry.id);
}

/** Les médias de la première scène d'abord, les autres derrière, dans leur ordre. */
export function mediaInSceneOrder<T extends { readonly id?: string | null }>(media: readonly T[], storyEffects: unknown): readonly T[] {
  const lead = firstSceneMediaIds(storyEffects)
    .map((id) => media.find((entry) => entry.id === id))
    .filter((entry, index, all): entry is T => entry !== undefined && all.indexOf(entry) === index);
  return lead.length === 0 ? media : [...lead, ...media.filter((entry) => !lead.includes(entry))];
}
