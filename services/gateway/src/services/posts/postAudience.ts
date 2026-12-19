import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { relationLevelIfAtLeast, type RelationLevel } from '@meeshy/shared/types/relation';
import { postCircleAudienceFeature, postCircleAudienceFloor } from '@meeshy/shared/utils/relation-levels';
import { comptesAuMoins, niveauxParmi } from '../friendship';
import { pairAccessAmong } from '../relations/pairAccess';
import type { RelationAccess } from '@meeshy/shared/utils/relation-access';
import type { RelationFeature } from '@meeshy/shared/utils/relation-levels';
import { teamPeersAdmitted } from '../relations/teamPeers';
import { USABLE_ACCOUNT_WHERE } from '../relations/usableAccount';
import { filterCommunityPostReadersAmong } from './communityVisibility';
import { filterDirectContactIdsAmong } from './directContactVisibility';

/**
 * La seule surface Prisma qu'une admission touche. `Pick<PrismaClient, …>`
 * plutôt qu'une interface maison — même raison que dans `postMentions` : les
 * délégués générés portent des surcharges que rien de recopié à la main ne
 * satisfait.
 */
export type PostAudiencePrisma = Pick<
  PrismaClient,
  'friendRequest' | 'userRelation' | 'community' | 'communityMember' | 'participant' | 'user'
>;

export interface PostAudienceParams {
  prisma: PostAudiencePrisma;
  /** L'auteur du post — le sommet du graphe qui définit « ami » et « co-membre ». */
  authorId: string;
  /** `Post.visibility`. Une valeur inconnue est traitée comme `FRIENDS`, jamais comme publique. */
  visibility: string | null | undefined;
  /** `Post.visibilityUserIds` — liste blanche en `ONLY`, liste noire en `EXCEPT`. */
  visibilityUserIds?: readonly string[];
  /**
   * `Post.communityId` — REQUIS, comme `visibility` : une publication `COMMUNITY`
   * posée dans une communauté ne s'admet qu'à ses lecteurs (#17178), et un appelant
   * qui l'omettrait rouvrirait la règle du co-membre sans que rien ne le signale.
   * `null` = publication sans communauté.
   */
  communityId: string | null;
  /** Les utilisateurs dont on teste le droit de voir. Ordre préservé dans le résultat. */
  candidateUserIds: readonly string[];
}

/**
 * Qui, parmi `candidateUserIds`, a le droit de CONSOMMER ce post — de le lire,
 * et donc d'être informé de son contenu.
 *
 * **Même audience que `canUserConsumePost` et que `buildPostVisibilityOrFilter`
 * (le filtre de feed) : amis ∪ contacts DM.** Trois formes pour une seule
 * question, imposées par la manière dont elle est posée — un lot de candidats
 * arbitraires ici, un destinataire unique là, une clause `where` pour les
 * requêtes de liste. Le dépôt les a laissées diverger une fois : ce filtre
 * n'admettait que les amis stricts, si bien qu'un contact DM non-ami voyait le
 * post dans son feed, recevait une notification quand on répondait à son
 * commentaire, et RIEN quand on le nommait dans ce même post. L'accord est
 * désormais verrouillé cas par cas
 * (`__tests__/unit/services/posts/postAudienceConsumption.test.ts`).
 *
 * L'audience d'INTERACTION (commenter, réagir) reste les amis stricts — c'est
 * l'asymétrie « voir ⊇ interagir » documentée dans `postVisibility.ts`, et son
 * verdict s'appelle `canUserInteractWithPost`. Notifier quelqu'un du contenu
 * d'un post relève de la lecture, pas de l'interaction : ce filtre est du côté
 * « voir », et son nom le dit.
 *
 * C'est l'INVERSE des énumérateurs d'audience du domaine social
 * (`SocialEventsHandler.getVisibilityFilteredRecipients`,
 * `createFriendContentNotificationsBatch`,
 * `createStoryCommentNotificationsBatch`). Eux répondent à « à qui pousser ? »
 * en dépliant le graphe de l'auteur ; l'ensemble qu'ils rendent EST leur
 * audience. Une mention pose la question dans l'autre sens : l'ensemble des
 * nommés est ARBITRAIRE — n'importe quel `@handle` du texte, ami ou non — et il
 * faut trancher, un par un, « celui-là a-t-il le droit ? ».
 *
 * D'où la différence qui justifie une fonction distincte plutôt qu'un appel aux
 * énumérateurs existants : pour `PUBLIC`, ils rendent `friendIds`. C'est un
 * choix de CIBLAGE (on ne pousse une publication qu'aux contacts), pas une
 * règle d'admission — un post public se LIT par n'importe qui. Réutiliser leur
 * réponse ici priverait de sa notification un inconnu légitimement nommé dans
 * un post public, le cas le plus courant de tous.
 *
 * Correspondance visibilité → admission :
 *
 * | `visibility`    | qui est admis                                         |
 * |-----------------|-------------------------------------------------------|
 * | `PUBLIC`        | tout le monde (aucune requête)                        |
 * | `FRIENDS`       | amis ∪ contacts DM de l'auteur                        |
 * | `EXCEPT`        | amis ∪ contacts DM, moins `visibilityUserIds`         |
 * | `ONLY`          | exactement `visibilityUserIds`                        |
 * | `COMMUNITY`     | posée dans une communauté : ses membres actifs et son |
 * |                 | créateur (#17178) ; sinon les co-membres de l'auteur  |
 * | `ACQUAINTANCES` | niveau effectif Connaissance et au-dessus (#13931)    |
 * | `CLOSE`         | niveau effectif Proche et au-dessus                   |
 * | `BLOOD`         | niveau effectif Sang                                  |
 * | `PRIVATE`       | personne                                              |
 * | inconnue        | comme `FRIENDS` — jamais comme publique               |
 *
 * Les trois audiences de CERCLE ne lisent que le NIVEAU EFFECTIF (le minimum des
 * deux accords, `niveauxParmi`) : un contact de message direct n'y entre JAMAIS,
 * et la lecture du lien DM n'est pas même tentée. Même table que le verdict
 * unitaire (`canUserViewPost`) et le filtre de liste (`buildPostVisibilityOrFilter`).
 *
 * **L'état du compte se juge pour TOUTES les audiences de graphe** (#20806) : un
 * auteur ou un lecteur inactif, supprimé ou désactivé ferme `FRIENDS` et `EXCEPT`
 * (et leur repli inconnu) comme il ferme les cercles par `pairAccessAmong` (#20679).
 * Une seule règle pour une même question, et le contact DM n'y échappe pas.
 *
 * **L'auteur est toujours admis**, y compris sur un `PRIVATE` : il possède le
 * post. Rien dans le graphe ne l'affirme (on n'est pas ami avec soi-même), donc
 * la règle est explicite.
 *
 * **En panne, on REFUSE.** Le graphe illisible n'admet personne, et
 * `filterCommunityPostReadersAmong` rend déjà un ensemble vide sur exception — même politique. Cette
 * fonction garde une frontière de confidentialité : l'échec d'une notification
 * légitime est réparable (la mention est persistée, elle reste visible en
 * ouvrant le post), la fuite d'un extrait de post privé sur un écran verrouillé
 * ne l'est pas.
 */
export async function filterPostConsumers(params: PostAudienceParams): Promise<string[]> {
  const { prisma, authorId, visibility, candidateUserIds } = params;

  if (candidateUserIds.length === 0) return [];

  // L'auteur ne passe par aucune règle de graphe : il voit son post quoi qu'il
  // arrive. Il est écarté des requêtes ci-dessous, puis réintroduit à sa place
  // d'origine par le filtre final.
  const others = candidateUserIds.filter((id) => id !== authorId);
  const admit = (allowed: (id: string) => boolean): string[] =>
    candidateUserIds.filter((id) => id === authorId || allowed(id));

  if (visibility === 'PUBLIC') return [...candidateUserIds];
  if (visibility === 'PRIVATE') return admit(() => false);

  const visibilityUserIdSet = new Set(params.visibilityUserIds ?? []);
  if (visibility === 'ONLY') return admit((id) => visibilityUserIdSet.has(id));

  if (visibility === 'COMMUNITY') {
    // Les seuls candidats, jamais la communauté entière (#14081).
    const readerIds = await filterCommunityPostReadersAmong(prisma, {
      authorId,
      communityId: params.communityId,
      candidates: others,
    });
    return admit((id) => readerIds.has(id));
  }

  const circleFeature = postCircleAudienceFeature(visibility);
  if (circleFeature) {
    if (others.length === 0) return admit(() => false);
    const verdicts = await circleVerdictsAmong(prisma, { feature: circleFeature, authorId, readerIds: others });
    return admit((id) => verdicts?.get(id)?.allowed === true);
  }

  // Restent `FRIENDS`, `EXCEPT`, et toute valeur inconnue — toutes adossées au
  // graphe social. Une visibilité que ce code ne connaît pas retombe ICI et non
  // sur `PUBLIC` : un mode ajouté demain au schéma sans passer par cette table
  // restreint par défaut au lieu d'ouvrir en grand.
  if (others.length === 0) return admit(() => false);

  // `EXCEPT` exclut nommément AVANT toute lecture du graphe, comme
  // `canUserViewPost` : un candidat sur la liste noire est refusé quelle que
  // soit la relation, donc il n'a rien à faire dans les bornes des requêtes.
  const excluded = (id: string) => visibility === 'EXCEPT' && visibilityUserIdSet.has(id);
  const judged = others.filter((id) => !excluded(id));
  if (judged.length === 0) return admit(() => false);

  // Même juge de l'état du compte que les audiences de cercle (`pairAccessAmong`,
  // #20679) : un auteur ou un lecteur inutilisable ferme l'admission (#20806).
  const usableIds = await usableAmong(prisma, [authorId, ...judged]);
  if (!usableIds?.has(authorId)) return admit(() => false);
  const live = judged.filter((id) => usableIds.has(id));
  if (live.length === 0) return admit(() => false);

  const levels = await levelsAmong(prisma, authorId, live);
  if (!levels) return admit(() => false);
  const friendIds = new Set(
    [...levels].filter(([, level]) => relationLevelIfAtLeast(level, 'FRIEND') !== null).map(([id]) => id)
  );

  // Le lien DM n'est interrogé que pour le RÉSIDU — les candidats dont
  // l'amitié n'a rien dit. Un lot entièrement composé d'amis ne coûte donc
  // aucune requête de plus qu'avant, et l'auteur aux 5 000 contacts n'est
  // jamais déplié : la borne `in` porte sur les seuls candidats restants.
  const residual = live.filter((id) => !friendIds.has(id));
  const directContactIds = await filterDirectContactIdsAmong(prisma, authorId, residual);

  // Une panne du graphe DM ne détruit PAS les amitiés déjà établies : elle ne
  // laisse indéterminé que le résidu, qu'on refuse. Refuser aussi les amis
  // perdrait des notifications légitimes pour une panne qui ne les concerne
  // pas — contrairement au graphe ami, dont l'échec ne laisse rien d'établi.
  const admittedByDm = directContactIds ?? new Set<string>();

  return admit((id) => !excluded(id) && (friendIds.has(id) || admittedByDm.has(id)));
}

/**
 * Les comptes UTILISABLES parmi `ids`, sous `USABLE_ACCOUNT_WHERE` — la moitié `where`
 * de la loi que `pairAccessAmong` juge par `isUsableAccount`, la même que les éventails
 * de notification lisent (#14234). Un id que la lecture ne rend pas vaut parti. `null`
 * quand la lecture échoue : l'appelant refuse.
 */
async function usableAmong(prisma: PostAudiencePrisma, ids: readonly string[]): Promise<ReadonlySet<string> | null> {
  try {
    const rows = await prisma.user.findMany({
      where: { id: { in: [...new Set(ids)] }, ...USABLE_ACCOUNT_WHERE },
      select: { id: true },
    });
    return new Set(rows.map((row) => row.id));
  } catch {
    return null;
  }
}

/**
 * Le niveau effectif de `authorId` avec CHACUN des `candidates` — l'intersection,
 * jamais le graphe entier. Un auteur à 5 000 contacts nommant une personne ne
 * doit pas coûter 5 000 lignes : `niveauxParmi` borne la lecture aux candidats.
 *
 * Rend `null` — et non une carte vide — quand la lecture échoue, pour que
 * l'appelant distingue « aucun lien parmi les candidats » de « on ne sait pas ».
 * Les deux mènent au refus, mais seul le second est une panne.
 */
async function levelsAmong(
  prisma: PostAudiencePrisma,
  authorId: string,
  candidates: readonly string[]
): Promise<ReadonlyMap<string, RelationLevel> | null> {
  try {
    return await niveauxParmi(prisma, authorId, candidates);
  } catch {
    return null;
  }
}

/**
 * Le verdict de la LOI (`resolveRelationAccess`) pour chaque lecteur candidat de
 * l'audience de cercle `feature` de `authorId` : le lien réel, le blocage, et le
 * privilège d'équipe (#16623) y sont jugés ensemble. `null` quand la lecture échoue —
 * l'appelant refuse, il n'ouvre jamais.
 */
async function circleVerdictsAmong(
  prisma: PostAudiencePrisma,
  params: { readonly feature: RelationFeature; readonly authorId: string; readonly readerIds: readonly string[] }
): Promise<ReadonlyMap<string, RelationAccess> | null> {
  try {
    return await pairAccessAmong(prisma, {
      feature: params.feature,
      subjectId: params.authorId,
      otherIds: params.readerIds,
      subjectIs: 'target',
    });
  } catch {
    return null;
  }
}

/** Borne de l'énumération d'une audience de cercle — au-delà, la diffusion est tronquée aux liens les plus proches. */
const CIRCLE_AUDIENCE_LIMIT = 5000;

/**
 * L'ÉNUMÉRATEUR d'une audience de cercle : les comptes de niveau effectif AU MOINS
 * celui de `visibility`, du plus proche au plus lointain, pour les diffusions qui
 * demandent « à qui pousser ? » (temps réel, traductions de story) plutôt que
 * « celui-là a-t-il le droit ? ».
 *
 * Rend `null` pour toute valeur qui n'est PAS une audience de cercle — l'appelant
 * garde alors son chemin historique —, et `[]` quand la lecture échoue : une
 * diffusion en panne n'atteint personne, elle n'ouvre jamais sur les amis.
 */
export async function circleAudienceIds(
  prisma: PostAudiencePrisma,
  authorId: string,
  visibility: string | null | undefined
): Promise<string[] | null> {
  const floor = postCircleAudienceFloor(visibility);
  const feature = postCircleAudienceFeature(visibility);
  if (!floor || !feature) return null;
  try {
    const [linked, colleagues] = await Promise.all([
      comptesAuMoins(prisma, authorId, floor, { limit: CIRCLE_AUDIENCE_LIMIT }),
      teamPeersAdmitted(prisma, { feature, subjectId: authorId, subjectIs: 'target' }),
    ]);
    return [...new Set([...linked.map((account) => account.id), ...colleagues])];
  } catch {
    return [];
  }
}
