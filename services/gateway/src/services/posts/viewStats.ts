import { POST_BREAKDOWNS, POST_COUNTERS } from './postCounters';

/**
 * LES COMPTEURS DE LECTURE d'une publication ne partent qu'à son AUTEUR
 * (#24775, directive porteur du 2026-12-19 : « on ne voit le nombre de vues
 * que si et seulement si on en est l'auteur »).
 *
 * Les trois clients se taisaient déjà à l'affichage (#24747) ; la donnée, elle,
 * partait à tout lecteur de toute surface. La loi est UNE fonction, et la
 * famille qu'elle garde n'est pas une liste choisie ici : ce sont les compteurs
 * que `postCounters.ts` déclare comme compteurs de LECTURE (`POST_COUNTERS`) et
 * leurs ventilations (`POST_BREAKDOWNS`). Un compteur ajouté là est gardé ici
 * sans qu'on y pense. Les compteurs d'ENGAGEMENT (j'aime, commentaires,
 * republications, partages, favoris) disent ce que l'audience a FAIT
 * publiquement : ils restent servis à tous.
 *
 * ## Charger n'est pas servir
 *
 * La passerelle continue de lire ces compteurs (classement du fil et des réels,
 * `story:viewed` adressé à l'auteur seul). C'est chaque SORTIE vers un lecteur
 * qui passe par cette projection : `withMentions` pour toute charge servie
 * (fil, listes, fiche, stories, plateau, réponses d'écriture), `emitPostToAudience`
 * pour toute diffusion, `chargerPostsParSon` pour la page d'un son,
 * `servedToAdminReader` pour les routes d'administration (#24846) et
 * `loadSoundStats` pour le total de lectures d'un son (#24840). Un cliquet
 * (`read-counters-selected-only-by-declared-sites.test.ts`) refuse toute
 * sélection de la famille hors de ces sites déclarés.
 *
 * ## Rétrocompatible (#9223)
 *
 * La clé RESTE, la valeur ne dit plus rien : 0 pour un compteur, `{}` pour une
 * ventilation. Un ancien client qui affichait le compteur à tout le monde
 * affiche 0 — exactement ce qu'il affichait pour une clé absente (`?? 0`) —, et
 * les trois fusions socket, qui REMPLACENT la publication par la charge reçue,
 * ne voient aucune clé disparaître. Aucune clé n'est AJOUTÉE à une projection
 * qui ne la portait pas (le plateau des stories ne lit que `viewCount`).
 *
 * ## Fail-closed
 *
 * Lecteur sans compte, auteur inconnu : rien. La loi ne connaît aucun RÔLE — un
 * ADMIN non auteur lit ce que lit un lecteur ordinaire, comme pour la liste
 * d'audience (`audienceList.ts`). La liste des spectateurs ne part QUE de sa
 * route dédiée, auditée pour l'administrateur (`viewerListAccess`) — jamais
 * d'une fiche d'administration (#24846).
 *
 * ## Une republication porte DEUX auteurs
 *
 * Le republieur lit les compteurs de SA publication ; l'original imbriqué
 * (`repostOf`) suit SON auteur, que la projection trouve par `author.id`.
 */
export type ViewStatsSubject = {
  readonly authorId?: unknown;
  readonly author?: unknown;
  readonly repostOf?: unknown;
};

export const VIEW_STAT_COUNTERS = POST_COUNTERS;
export const VIEW_STAT_BREAKDOWNS = POST_BREAKDOWNS;

const SILENCED: Readonly<Record<string, number | Readonly<Record<string, never>>>> = Object.freeze({
  ...Object.fromEntries(VIEW_STAT_COUNTERS.map((champ) => [champ, 0])),
  ...Object.fromEntries(VIEW_STAT_BREAKDOWNS.map((champ) => [champ, {}])),
});

const nonBlankString = (value: unknown): string | null =>
  typeof value === 'string' && value.length > 0 ? value : null;

export function viewStatsOwnerOf(post: ViewStatsSubject): string | null {
  const declared = nonBlankString(post.authorId);
  if (declared) return declared;
  const author = post.author;
  if (!author || typeof author !== 'object') return null;
  return nonBlankString((author as { readonly id?: unknown }).id);
}

export function mayReadViewStats(post: ViewStatsSubject, viewerId: string | null | undefined): boolean {
  const owner = viewStatsOwnerOf(post);
  return Boolean(viewerId) && owner !== null && owner === viewerId;
}

function silenced<T extends object>(post: T): T {
  const carried = Object.entries(SILENCED).filter(([champ]) => champ in post);
  if (carried.length === 0) return post;
  return { ...post, ...Object.fromEntries(carried) };
}

export function withViewStatsFor<T extends object>(post: T, viewerId: string | null | undefined): T {
  const root = mayReadViewStats(post, viewerId) ? post : silenced(post);
  const nested: unknown = (root as ViewStatsSubject).repostOf;
  if (!nested || typeof nested !== 'object') return root;
  const servedNested = withViewStatsFor(nested, viewerId);
  return servedNested === nested ? root : { ...root, repostOf: servedNested };
}
