import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';
import { PostType } from '@meeshy/shared/prisma/client';

import { filterConsumablePostIds } from './postConsumptionGate';
import type { StoryTrayWindow } from './storyTrayWindow';

/**
 * LES DISPARITIONS D'UNE DIFFÉRENCE DE STORIES : ce qu'un client synchronisé à `since` doit retirer de son plateau.
 *
 * La différence ne rend que ce que le lecteur peut encore lire, et les trois clients la fusionnent sans rien retirer :
 * une story qui a cessé d'exister POUR LUI doit donc s'annoncer. Deux raisons, une seule liste (`meta.deletedIds`,
 * `meta.deletedStoryIds`), que les applications installées retirent déjà :
 *  - elle est SUPPRIMÉE ({@link removedStories}). `story:deleted` ne se rejoue pas : sans cette liste, une story
 *    supprimée pendant que l'app était fermée restait dans son cache ;
 *  - elle lui est REFERMÉE ({@link storiesClosedToReader}, #26655) : audience resserrée, passée en privé, mise hors
 *    ligne par la modération.
 */

/**
 * Plafond des disparitions d'une réponse. Le filtre de visibilité borne déjà au cercle du lecteur : 500 sur une même
 * fenêtre est très large. Au-delà, `getStories` le DIT, et le client relit tout.
 */
export const STORY_TOMBSTONE_LIMIT = 500;

type Reads = {
  readonly prisma: PrismaClient;
  readonly userId: string;
  readonly since: Date;
  /** Le filtre de visibilité du plateau lui-même : la liste et le plateau ne peuvent pas se contredire. */
  readonly audience: Prisma.PostWhereInput;
  readonly trayWindow: StoryTrayWindow;
};

/** Peut dépasser {@link STORY_TOMBSTONE_LIMIT} : ce dépassement est la troncature que l'appelant annonce. */
export async function storyDisappearances(reads: Reads): Promise<string[]> {
  const [removed, closed] = await Promise.all([removedStories(reads), storiesClosedToReader(reads)]);
  return [...removed, ...closed];
}

/**
 * Les stories supprimées depuis `since`, sous le filtre de visibilité du plateau : la liste ne doit pas divulguer
 * l'existence d'une story que le lecteur n'a jamais eu le droit de voir.
 *
 * Couvre aussi l'expiration, mais tard : le balayage (`ExpiredStoriesCleanupService`) ne pose `deletedAt` qu'une fois
 * passée la fenêtre d'archive de l'auteur (`EPHEMERAL_AUTHOR_ARCHIVE_MS`). Entre l'échéance et ce masquage, le client
 * est le SEUL à filtrer.
 *
 * Ligne SONDE (`LIMIT + 1`), comme `hasMore` : la liste n'a aucun curseur de reprise, et `length === LIMIT`
 * confondrait une liste coupée avec une fenêtre de très exactement LIMIT suppressions, qui est complète.
 */
async function removedStories({ prisma, since, audience, trayWindow }: Reads): Promise<string[]> {
  const rows = await prisma.post.findMany({
    where: {
      type: PostType.STORY,
      deletedAt: { not: null },
      updatedAt: { gt: since },
      AND: [audience, ...trayWindow.heldSince(since)],
    },
    select: { id: true },
    orderBy: { updatedAt: 'desc' },
    take: STORY_TOMBSTONE_LIMIT + 1,
  });
  return rows.map(({ id }) => id);
}

/**
 * Les deux écritures qui referment une story : l'édition de son auteur (`editMark`) et la modération, qui retient
 * l'audience de l'auteur dès qu'elle sert autre chose (`heldAuthorAudience`).
 */
const AUDIENCE_MAY_HAVE_CHANGED: Prisma.PostWhereInput = { OR: [{ isEdited: true }, { moderationPriorVisibility: { not: null } }] };

/**
 * Les stories modifiées depuis `since` que le lecteur a EUES et n'a plus le droit de voir. Refermée PUIS supprimée, une
 * story sort de {@link removedStories}, que gouverne son audience du moment : elle s'annonce ici.
 *
 * Aucune audience passée n'est gardée en base : ce qui prouve que le lecteur a pu voir une story est sa propre trace,
 * une impression (son rail l'a montrée) ou une vue (il l'a ouverte), que l'ingestion n'écrit qu'après avoir jugé
 * l'audience. Sans trace, rien ne s'annonce : dire l'identifiant apprendrait qu'une story existe à qui elle a toujours
 * été fermée. « Plus le droit » est le verdict de consommation, pas le seul filtre du plateau : un lecteur que la
 * story nomme encore la garde.
 *
 * Ce que cette liste ne dit PAS, et que la lecture entière bornée des clients continue de couvrir : une story refermée
 * sans avoir été montrée, un blocage ou une amitié rompue (rien n'écrit sur la story). C'est aussi pourquoi son
 * plafond ne s'annonce pas comme une troncature : elle n'a jamais promis d'être complète.
 */
async function storiesClosedToReader({ prisma, userId, since, audience, trayWindow }: Reads): Promise<string[]> {
  const changed = await prisma.post.findMany({
    where: {
      type: PostType.STORY,
      authorId: { not: userId },
      updatedAt: { gt: since },
      AND: [trayWindow.served, AUDIENCE_MAY_HAVE_CHANGED],
    },
    select: { id: true },
    orderBy: { updatedAt: 'desc' },
    take: STORY_TOMBSTONE_LIMIT,
  });
  if (changed.length === 0) return [];

  const ids = changed.map(({ id }) => id);
  const ofReader = { where: { userId, postId: { in: ids } }, select: { postId: true } } as const;
  const [shown, opened, open] = await Promise.all([
    prisma.postImpression.findMany({ ...ofReader, distinct: ['postId'] }),
    prisma.postView.findMany(ofReader),
    prisma.post.findMany({ where: { id: { in: ids }, AND: [audience] }, select: { id: true } }),
  ]);
  const held = new Set([...shown, ...opened].map(({ postId }) => postId));
  const inTray = new Set(open.map(({ id }) => id));
  const outOfTray = ids.filter((id) => held.has(id) && !inTray.has(id));
  const stillReadable = await filterConsumablePostIds(prisma, outOfTray, userId);
  return outOfTray.filter((id) => !stillReadable.has(id));
}
