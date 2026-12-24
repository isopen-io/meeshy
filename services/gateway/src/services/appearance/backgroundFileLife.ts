/**
 * LA VIE DU FICHIER D'UN FOND DE CONVERSATION (#26356).
 *
 * Une pièce marquée fond, qu'aucun message ne porte, vit tant qu'un réglage la NOMME : le
 * fond commun de sa conversation, ou le fond personnel de qui l'a envoyée. Dès que plus
 * aucun ne la nomme, le ménage quotidien des orphelins l'efface, ligne ET fichier. La
 * destruction de la conversation et celle du compte l'emportent sans attendre.
 *
 * On cherche son identifiant dans le réglage TEL QU'IL EST ÉCRIT, sans passer par la lecture
 * du contrat : un réglage écrit par une version plus récente, que celle-ci ne sait pas lire
 * après un retour arrière, garde son fichier. Ne pas comprendre interdit de montrer
 * (`backgroundFileReading.ts`) ; cela interdit aussi de détruire.
 */
import type { Prisma, PrismaClient } from '@meeshy/shared/prisma/client';

export type BackgroundFileLifePrisma = Pick<PrismaClient, 'conversation' | 'messageAttachment' | 'userConversationPreferences'>;

const names = (setting: unknown, attachmentId: string): boolean => JSON.stringify(setting ?? null).includes(`"${attachmentId}"`);

/**
 * La marque se relit ICI, jamais dans une liste faite plus tôt : une passe dure, et le
 * fichier a pu être choisi entre-temps. Une lecture qui échoue PROPAGE : sans réponse, on
 * ne supprime rien.
 */
export async function backgroundFileInUse(prisma: BackgroundFileLifePrisma, attachmentId: string): Promise<boolean> {
  const piece = await prisma.messageAttachment.findUnique({ where: { id: attachmentId }, select: { uploadedBy: true, wallpaperConversationId: true } });
  if (!piece?.wallpaperConversationId) return false;
  const { uploadedBy: userId, wallpaperConversationId: conversationId } = piece;
  const [conversation, personal] = await Promise.all([
    prisma.conversation.findUnique({ where: { id: conversationId }, select: { sharedBackground: true } }),
    prisma.userConversationPreferences.findUnique({ where: { userId_conversationId: { userId, conversationId } }, select: { appearance: true } }),
  ]);
  return names(conversation?.sharedBackground, attachmentId) || names(personal?.appearance, attachmentId);
}

/**
 * Ce que porte l'index partiel, et ce que la requête doit répéter pour qu'il serve. Prisma
 * envoie ses filtres sous `$expr`, qui ne prend jamais un index partiel
 * (`services/messaging/lapsedMessages.ts`) : la question se pose donc en filtre natif, où
 * `messageId: null` vaut aussi pour une clé absente.
 */
export const MARKED_AS_BACKGROUND = { wallpaperConversationId: { $type: 'objectId' } } as const;

const idOf = (row: Prisma.JsonValue): readonly string[] => {
  const id = (row as { readonly _id?: { readonly $oid?: unknown } } | null)?._id?.$oid;
  return typeof id === 'string' ? [id] : [];
};

/** Les fichiers de fond d'une conversation, tous membres confondus ; une pièce partie dans un message n'en est pas. */
export async function backgroundFileIds(
  prisma: Pick<PrismaClient, 'messageAttachment'>,
  { conversationId, take }: { readonly conversationId: string; readonly take: number },
): Promise<readonly string[]> {
  const rows: Prisma.JsonValue = await prisma.messageAttachment.findRaw({
    filter: { wallpaperConversationId: { ...MARKED_AS_BACKGROUND.wallpaperConversationId, $eq: { $oid: conversationId } }, messageId: null },
    options: { projection: { _id: 1 }, limit: take },
  });
  return Array.isArray(rows) ? rows.flatMap(idOf) : [];
}
