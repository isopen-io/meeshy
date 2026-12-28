/**
 * CE QU'UNE PERSONNE A CHANGÉ POUR ELLE SEULE (#26643).
 *
 * Épingler, mettre en sourdine, archiver, ranger, renommer, effacer l'historique ou remettre à zéro n'écrivent que la
 * ligne `UserConversationPreferences` de la personne : la conversation, que tous lisent, ne bouge pas. Un appareil qui a
 * manqué la diffusion ne revoyait donc le geste qu'à la relecture complète. `updatedAt` de cette ligne EST l'horloge du
 * geste : chaque écrivain l'avance, sans rien de plus à écrire. Un delta la lit ici, pour sa fenêtre.
 *
 * Elle ne passe pas par `OwnConversationClock` (`ownClock.ts`), dont l'existence dit autre chose : elle rend visible une
 * conversation silencieuse (`emptyDirectVisibility`) et met chaque page de la liste en deux temps.
 *
 * Une lecture qui échoue fait échouer le delta : servi sans elle, il ferait avancer le filigrane du client par-dessus un
 * geste que rien ne lui rendrait.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { OwnClock, OwnClocks } from './ownClock';

export type PreferenceMove = Pick<OwnClock, 'userId' | 'conversationId' | 'updatedAt'>;

export const NO_PREFERENCE_MOVES: readonly PreferenceMove[] = [];

/** Les préférences écrites depuis `since`, borne comprise : `changedSince` départage la milliseconde. */
export async function loadPreferenceMoves(
  prisma: Pick<PrismaClient, 'userConversationPreferences'>,
  { userId, since }: { readonly userId: string | null | undefined; readonly since: Date },
): Promise<readonly PreferenceMove[]> {
  if (!userId) return NO_PREFERENCE_MOVES;
  return prisma.userConversationPreferences.findMany({
    where: { userId, updatedAt: { gte: since } },
    select: { userId: true, conversationId: true, updatedAt: true },
  });
}

const STILL = { lineAt: null, activityAt: null, reactionAt: null, reactionId: null } as const;

/** Les horloges d'un DELTA. Elles datent une ligne ; seules les horloges propres disent ce que la personne VOIT. */
export function withPreferenceMoves(clocks: OwnClocks, moves: readonly PreferenceMove[]): OwnClocks {
  if (moves.length === 0) return clocks;
  return new Map([...clocks, ...moves.map((move) => {
    const own = clocks.get(move.conversationId);
    const clock: OwnClock = own && own.updatedAt >= move.updatedAt ? own : { ...STILL, ...own, ...move };
    return [move.conversationId, clock] as const;
  })]);
}
