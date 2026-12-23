/**
 * **EXPORTER EN TOUT OU PARTIE** (#25964) — LOI PURE à trois miroirs, vecteurs
 * `packages/shared/fixtures/imager/parts.vectors.json`.
 *
 * La citation, le texte, les médias et le lien se masquent. Une carte garde
 * TOUJOURS un élément de son corps (texte, média ou lien) : une image vide
 * n'est pas un export. Ces choix tiennent au contenu, pas au goût : ils ne
 * s'enregistrent pas dans le format par défaut.
 */
export const IMAGER_PARTS = ['quote', 'text', 'media', 'link'] as const;
export type ImagerPart = (typeof IMAGER_PARTS)[number];

const BODY: readonly ImagerPart[] = ['text', 'media', 'link'];

const ordered = (parts: readonly ImagerPart[]): readonly ImagerPart[] => IMAGER_PARTS.filter((part) => parts.includes(part));

export function visibleParts(present: readonly ImagerPart[], hidden: readonly ImagerPart[]): readonly ImagerPart[] {
  const shown = ordered(present).filter((part) => !hidden.includes(part));
  const body = shown.some((part) => BODY.includes(part));
  return body ? shown : ordered(present).filter((part) => BODY.includes(part) || !hidden.includes(part));
}

/** Les éléments qu'on peut masquer : la citation, et le corps dès qu'il a deux éléments. */
export function offeredParts(present: readonly ImagerPart[]): readonly ImagerPart[] {
  const body = present.filter((part) => BODY.includes(part));
  return ordered(present).filter((part) => part === 'quote' || body.length > 1);
}

/** Masque ou montre un élément — sans effet sur un élément absent, ni sur le dernier du corps. */
export function togglePart(present: readonly ImagerPart[], hidden: readonly ImagerPart[], part: ImagerPart): readonly ImagerPart[] {
  if (!present.includes(part)) return hidden;
  if (hidden.includes(part)) return hidden.filter((candidate) => candidate !== part);
  const left = visibleParts(present, hidden).filter((candidate) => candidate !== part);
  return left.some((candidate) => BODY.includes(candidate)) ? ordered([...hidden, part]) : hidden;
}

export type VisualPick = { readonly excluded: readonly string[]; readonly featured: string | null };

/**
 * Toucher la vignette d'un visuel. Quand la carte n'en montre qu'un (`exclusive` :
 * « une seule » ou en fond), le toucher le CHOISIT ; sinon il l'ajoute ou le
 * retire, le dernier restant toujours.
 */
export function pickVisual(ids: readonly string[], pick: VisualPick, tap: { readonly id: string; readonly exclusive: boolean }): VisualPick {
  if (!ids.includes(tap.id)) return pick;
  const without = pick.excluded.filter((id) => id !== tap.id);
  if (tap.exclusive) return { excluded: without, featured: tap.id };
  if (pick.excluded.includes(tap.id)) return { ...pick, excluded: without };
  const kept = ids.filter((id) => id !== tap.id && !pick.excluded.includes(id));
  return kept.length === 0 ? pick : { excluded: [...pick.excluded, tap.id], featured: pick.featured === tap.id ? null : pick.featured };
}
