/**
 * LA GARDE de l'apparence d'une conversation (#10631, #10632, § 10.1) —
 * module UNIQUE appelé par la route AVANT `writeConversationPreferences`.
 *
 *   0. le lecteur est MEMBRE de la conversation — sinon 403 `not-a-participant`,
 *      AVANT toute autre question (#10651) : un non-membre reçoit la même
 *      réponse quel que soit le fond demandé, ni la forme de l'entrée, ni ses
 *      possessions, ni une pièce jointe ne sont examinées pour lui ;
 *   1. `parseConversationAppearance` strict — sinon 400 `INVALID_APPEARANCE` ;
 *   2. `design` : le pack existe au registre `wallpaper` (non masqué), le modèle
 *      est dans son contrat, et le lecteur le POSSÈDE (`isPackOwned`) — sinon
 *      403 `PACK_NOT_OWNED`, un pack inconnu compris (on ne confirme pas son
 *      existence) ;
 *   3. `photo`, `video` : le fichier passe `backgroundMediaGuard.ts` (#26356), la
 *      garde que le fond commun appelle aussi — une pièce en clair de CETTE
 *      conversation que le lecteur LIT encore, ou un dépôt qu'il vient de faire.
 *
 * L'appartenance reste AUSSI vérifiée par l'écrivain unique, pour tout fond.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { isFreePack, isPackOwned } from '@meeshy/shared/types/content-pack';
import { ownedPackKeys } from '@meeshy/shared/types/pack-ownership';
import { isMediaBackground, parseConversationAppearance, type ConversationAppearance } from '@meeshy/shared/types/conversation-appearance';
import type { PackIndex } from '../packs/PackIndex';
import { refuseBackgroundFile } from './backgroundMediaGuard';
import { BACKGROUND_REFUSALS, type BackgroundRefusal } from './backgroundRefusal';

export type AppearanceGuardOutcome =
  | { readonly kind: 'ok'; readonly appearance: ConversationAppearance }
  | { readonly kind: 'not-a-participant' }
  | { readonly kind: 'refused'; readonly refusal: BackgroundRefusal };

export type AppearanceGuardParams = {
  readonly prisma: PrismaClient;
  readonly index: PackIndex;
  readonly userId: string;
  readonly conversationId: string;
  readonly input: unknown;
};

export async function designOwned({ prisma, index, userId }: Pick<AppearanceGuardParams, 'prisma' | 'index' | 'userId'>, pack: string, design: string): Promise<boolean> {
  const entry = index.entries('wallpaper').find((candidate) => candidate.slug === pack && !candidate.hidden);
  if (entry === undefined || !index.itemKeys(entry).includes(design)) return false;
  if (isFreePack(entry)) return true;
  const owned = ownedPackKeys(await prisma.userPackOwnership.findMany({ where: { userId }, select: { packKey: true } }));
  return isPackOwned({ domain: 'wallpaper', slug: pack, price: entry.price, reward: entry.reward }, owned);
}

async function isMember({ prisma, userId, conversationId }: AppearanceGuardParams): Promise<boolean> {
  return (await prisma.participant.findFirst({ where: { userId, conversationId, isActive: true }, select: { id: true } })) !== null;
}

async function refuseAppearance(params: AppearanceGuardParams, { background }: ConversationAppearance): Promise<BackgroundRefusal | null> {
  if (background.kind === 'design') return (await designOwned(params, background.pack, background.design)) ? null : BACKGROUND_REFUSALS['not-owned'];
  if (!isMediaBackground(background)) return null;
  const { prisma, userId, conversationId } = params;
  return refuseBackgroundFile(prisma, { userId, conversationId, background, use: { kind: 'personal' } });
}

export async function validateConversationAppearance(params: AppearanceGuardParams): Promise<AppearanceGuardOutcome> {
  if (!(await isMember(params))) return { kind: 'not-a-participant' };
  const appearance = parseConversationAppearance(params.input);
  if (appearance === null) return { kind: 'refused', refusal: BACKGROUND_REFUSALS.invalid };
  const refusal = await refuseAppearance(params, appearance);
  return refusal === null ? { kind: 'ok', appearance } : { kind: 'refused', refusal };
}
