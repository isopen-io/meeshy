import type { Prisma } from '@meeshy/shared/prisma/client';
import { MESSAGE_EFFECT_FLAGS } from '@meeshy/shared/types/message-effect-flags';
import { contentExitLawOfSource, type ContentExitProjection } from '@meeshy/shared/utils/content-exit-law';
import { unsetOrNull } from '../../utils/prisma-unset';

/**
 * #10429 — UN MESSAGE QUI DISPARAÎT NE SORT PAS PAR LA RECHERCHE.
 *
 * La recherche rend un message par son CONTENU : une vue unique ou une flamme
 * (à durée, après lecture, ou déclarée par sa seule échéance) y voyagerait en
 * clair jusqu'à l'appareil, et le seul fait qu'elle RÉPONDE à la requête dirait
 * un mot de son texte. La loi de sortie en décide, sur le message ET ses pièces
 * jointes, fermée sur toute colonne non lue : seul un contenu ordinaire paraît.
 * Le flou n'est pas une disparition.
 *
 * Miroir serveur de `GlobalSearchViewModel.appearsInSearch` (iOS, #9619). Les
 * deux portes de recherche de la passerelle l'appliquent :
 * `GET …/messages/search` et `GET …/messages?view=search`.
 */
export const SEARCH_EXIT_LAW_SELECT = {
  isViewOnce: true,
  isBlurred: true,
  effectFlags: true,
  ephemeralDuration: true,
  expiresAt: true,
  attachments: { select: { isViewOnce: true, isBlurred: true, effectFlags: true } },
} as const;

export const appearsInSearch = (message: ContentExitProjection): boolean =>
  contentExitLawOfSource(message).nature === 'ordinary';

const { EPHEMERAL, BLURRED, VIEW_ONCE, EPHEMERAL_AFTER_READ, ...APPEARANCE } = MESSAGE_EFFECT_FLAGS;
/** Les bits qui font disparaître un message ; le flou n'en est pas un. */
export const VANISHING_BITS = EPHEMERAL | VIEW_ONCE | EPHEMERAL_AFTER_READ;

/** Toute protection qui fait disparaître, seule ou avec UN effet d'apparence : Prisma ne sait pas comparer des bits. */
const VANISHING_FLAGS = [0, ...Object.values(APPEARANCE)].flatMap((appearance) =>
  Array.from({ length: 16 }, (_, protection) => protection)
    .filter((protection) => (protection & VANISHING_BITS) !== 0)
    .map((protection) => protection | appearance));

/**
 * La même loi, dite à la BASE (#14367). Écarté seulement après lecture, un
 * message protégé qui porte le mot coûtait une lecture de plus : la DURÉE de la
 * réponse disait ce que la page taisait. Écarté ici, il ne coûte rien.
 *
 * {@link appearsInSearch} reste le contrôle qui fait foi : la base ne voit ni
 * une pièce protégée sur un message ordinaire, ni plusieurs effets combinés.
 */
const DISCOVERABLE: Prisma.MessageWhereInput = {
  AND: [
    { isViewOnce: false },
    { effectFlags: { notIn: VANISHING_FLAGS } },
    unsetOrNull('ephemeralDuration'),
    unsetOrNull('expiresAt'),
  ],
};

/** Ajoute la loi à une portée, sans toucher à ses autres clauses. */
export const onlyDiscoverable = <W extends Prisma.MessageWhereInput>(where: W): W & { AND: Prisma.MessageWhereInput[] } => {
  const prior = where.AND === undefined ? [] : Array.isArray(where.AND) ? where.AND : [where.AND];
  return { ...where, AND: [...prior, DISCOVERABLE] };
};

/** La même, pour un pipeline brut, qui sait lire des bits et où `null` dit aussi « absent ». */
export const DISCOVERABLE_RAW = {
  isViewOnce: { $ne: true },
  ephemeralDuration: null,
  expiresAt: null,
  $nor: [{ effectFlags: { $bitsAnySet: VANISHING_BITS } }],
} as const;
