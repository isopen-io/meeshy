/**
 * « Notifications de ses nouveautés » (#19434) — ce que la fiche d'une personne SERT au lecteur :
 * sera-t-il prévenu des publications de cet auteur ?
 *
 * - exception `false` : non ;
 * - exception `true` : oui si la loi le laisse au plancher Connaissance (le même que l'éventail,
 *   `resolveEntourage`) — lien vivant, aucun blocage ; chez un auteur mineur déclaré, son cran tient ;
 * - aucune exception : le DÉFAUT de la famille « publication » (Proche et au-dessus). Jamais le cran
 *   que l'auteur a réellement choisi : c'est SON réglage, et le servir le dirait à chaque lecteur.
 *
 * Une lecture en échec répond `false` : l'interrupteur se montre éteint, rien n'est promis. Les
 * lectures partent ENSEMBLE et SANS CONDITION (`niveauEffectifUniforme`, comme `linkedPerson`) : leur
 * nombre ne dit ni un blocage ni un lien retombé (#20502).
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { resolveRelationAccess } from '@meeshy/shared/utils/relation-access';
import { isBlockedBetween } from '../../utils/blocking';
import { niveauEffectifUniforme } from '../friendship';
import { peopleOf, type PairAccessDb } from './pairAccess';

export type NewsNotifyDb = PairAccessDb & Pick<PrismaClient, 'user'>;

export async function newsNotifyServed(
  prisma: NewsNotifyDb,
  params: { readonly readerId: string; readonly authorId: string; readonly exception: boolean | null | undefined },
): Promise<boolean> {
  const { readerId, authorId, exception } = params;
  if (exception === false || readerId === authorId) return false;
  try {
    const [level, blocked, people] = await Promise.all([
      niveauEffectifUniforme(prisma, readerId, authorId),
      isBlockedBetween(prisma, readerId, authorId),
      peopleOf(prisma, [authorId, readerId], new Date()),
    ]);
    const reader = people.get(readerId);
    const author = people.get(authorId);
    if (!reader?.usable || !author?.usable) return false;
    return resolveRelationAccess({
      viewerId: readerId,
      targetId: authorId,
      grantedByViewer: level,
      grantedByTarget: level,
      sharesCommunity: false,
      blockedEitherWay: blocked,
      viewerMinor: reader.age,
      targetMinor: author.age,
      viewerRole: reader.role,
      targetRole: author.role,
      feature: 'notify.newContent',
      // « Suivre » ne passe pas le cran d'un auteur mineur déclaré (même règle que l'éventail).
      ownerAudience: exception === true && author.age !== 'minor' ? 'ACQUAINTANCE' : undefined,
    }).allowed;
  } catch {
    return false;
  }
}
