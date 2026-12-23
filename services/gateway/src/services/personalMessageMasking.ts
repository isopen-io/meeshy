/**
 * LE MASQUAGE PERSONNEL D'UN MESSAGE NOMMÉ — la sonde chaude, partagée (#20986).
 *
 * « Supprimer pour moi » (`UserMessageDeletion`) et « effacer l'historique »
 * (`UserConversationPreferences.clearHistoryBefore`) sont deux tables qu'aucun
 * `deletedAt` ne croise : un message masqué par l'une ou l'autre reste
 * parfaitement vivant pour tout le monde, et la question « est-il masqué ? » ne
 * se pose que par LECTEUR.
 *
 * `resolveVisibleLastMessage` répond à cette question pour les surfaces de
 * lecture, `resolvePersonalPreviewOverrides` pour l'aperçu poussé. Les deux
 * cherchent un REMPLAÇANT, donc les deux paient une lecture de plus. Ce module
 * ne porte que la question ANTÉRIEURE, celle qui n'a pas besoin de remplaçant —
 * **ce message-ci, pour ces lecteurs-ci, est-il masqué ?** — parce que l'extrait
 * d'une réaction n'a rien à remplacer : le message réagi est désigné par la
 * réaction, et s'il est masqué il n'y a rien à dire, pas autre chose à dire.
 *
 * ## Ce que la sonde rend, et pourquoi elle ne DÉCIDE pas
 *
 * `{ hiddenFor, complete }` : les comptes pour qui le message est masqué, et si
 * la mesure a bien eu lieu. Un troisième état se DÉCLARE, il ne se glisse pas
 * dans une valeur qui a déjà un sens : c'est l'appelant qui décide ce que vaut
 * une lecture tombée. Ses deux consommateurs se taisent alors (#26042) — le
 * texte, comme le seul rang, dirait peut-être l'existence d'une ligne que ce
 * lecteur ne doit pas connaître.
 *
 * ## Deux lectures, une seule DIRECTION de comparaison
 *
 * Les deux formes ci-dessous lisent les mêmes deux tables dans les deux sens de
 * l'index (un message × N comptes ; un compte × N messages). Ce qui ne doit pas
 * diverger entre elles n'est pas le `where`, c'est la BORNE :
 * `applyPersonalHistoryHiding` rend visible un message écrit À l'instant du
 * seuil (`createdAt: { gte: cutoff }`), donc masqué ⟺
 * `createdAt < clearHistoryBefore` ⟺ `clearHistoryBefore > createdAt`. Stricte
 * des deux côtés : la même, énoncée à l'envers. Elle est écrite UNE fois, ici.
 */

export type PersonalMaskVerdict = 'visible' | 'masked' | 'unknown';

export interface PersonalMaskingPrisma {
  readonly userMessageDeletion: {
    findMany(args: unknown): Promise<Array<{ userId: string }>>;
  };
  readonly userConversationPreferences: {
    findMany(args: unknown): Promise<Array<{ userId: string }>>;
  };
}

export interface PersonalMaskingByUserPrisma {
  readonly userMessageDeletion: {
    findMany(args: unknown): Promise<Array<{ messageId: string }>>;
  };
}

/**
 * Qui masque CE message. `complete: false` ⇒ la mesure n'a pas eu lieu.
 *
 * `cause` porte l'erreur avalée : la sonde ne journalise pas elle-même (elle
 * n'a pas le contexte de son appelant, et deux appelants ne nomment pas le même
 * incident), mais elle ne la PERD pas non plus — un repli silencieux dont la
 * raison est introuvable est un repli qu'on ne corrigera jamais.
 */
export interface MessageMaskingScan {
  readonly hiddenFor: ReadonlySet<string>;
  /** Ceux qui ont ce message en `UserMessageDeletion`, sans ceux qui ont seulement effacé leur historique (#26042). */
  readonly deletedFor: ReadonlySet<string>;
  readonly complete: boolean;
  readonly cause?: unknown;
}

/** Quels messages CE lecteur masque. `complete: false` ⇒ la mesure n'a pas eu lieu. */
export interface ReaderMaskingScan {
  readonly hidden: ReadonlySet<string>;
  readonly complete: boolean;
  readonly cause?: unknown;
}

const EMPTY: ReadonlySet<string> = new Set();

/**
 * UN message, N comptes — la forme du fan-out temps réel.
 *
 * Deux lectures indexées qui ne portent que sur ce message : la clé unique
 * `userId_messageId`, et les seuls seuils d'effacement POSTÉRIEURS à lui. Un
 * lecteur qui n'a rien masqué n'apparaît dans ni l'une ni l'autre — c'est le cas
 * de l'écrasante majorité des diffusions, et le prix de la garde y est deux
 * lectures qui ne rendent rien.
 */
export async function scanMessageMasking(
  prisma: PersonalMaskingPrisma,
  params: {
    readonly conversationId: string;
    readonly message: { readonly id: string; readonly createdAt: Date };
    readonly userIds: readonly string[];
  },
): Promise<MessageMaskingScan> {
  const { conversationId, message, userIds } = params;
  if (userIds.length === 0) return { hiddenFor: EMPTY, deletedFor: EMPTY, complete: true };
  try {
    const [deletions, cutoffs] = await Promise.all([
      prisma.userMessageDeletion.findMany({
        where: { messageId: message.id, userId: { in: [...userIds] } },
        select: { userId: true },
      }),
      prisma.userConversationPreferences.findMany({
        where: { conversationId, userId: { in: [...userIds] }, clearHistoryBefore: { gt: message.createdAt } },
        select: { userId: true },
      }),
    ]);
    return { hiddenFor: new Set([...deletions, ...cutoffs].map((row) => row.userId)), deletedFor: new Set(deletions.map((row) => row.userId)), complete: true };
  } catch (cause) {
    return { hiddenFor: EMPTY, deletedFor: EMPTY, complete: false, cause };
  }
}

/**
 * UN compte, N messages — la forme d'une page de liste.
 *
 * Elle ne lit QUE `UserMessageDeletion`. Ce n'est pas un oubli, et c'est la
 * raison pour laquelle la loi doit vivre dans la RÉSOLUTION : le chemin REST
 * replie déjà `clearHistoryBefore` dans le PLANCHER qu'il sert par conversation
 * (`core-list.ts`, `historyFloorFor`), donc le seuil y est honoré avant que la
 * résolution ne commence. Le chemin temps réel, lui, ne le repliait nulle part —
 * d'où la forme ci-dessus, qui le lit.
 */
export async function scanReaderMasking(
  prisma: PersonalMaskingByUserPrisma,
  params: { readonly userId: string | null; readonly messageIds: readonly string[] },
): Promise<ReaderMaskingScan> {
  const { userId, messageIds } = params;
  if (userId === null || messageIds.length === 0) return { hidden: EMPTY, complete: true };
  try {
    const rows = await prisma.userMessageDeletion.findMany({
      where: { userId, messageId: { in: [...messageIds] } },
      select: { messageId: true },
    });
    return { hidden: new Set(rows.map((row) => row.messageId)), complete: true };
  } catch (cause) {
    return { hidden: EMPTY, complete: false, cause };
  }
}

/**
 * Le verdict pour UN lecteur, depuis l'une ou l'autre sonde.
 *
 * Un lecteur sans compte (`userId: null` — un invité de lien) n'a aucune ligne
 * dans ces deux tables : il ne masque rien, et c'est `visible`, jamais
 * `unknown`. La distinction compte, puisque `unknown` fait taire l'extrait.
 */
export const maskVerdictOf = (
  scan: { readonly complete: boolean },
  hidden: boolean,
): PersonalMaskVerdict => (!scan.complete ? 'unknown' : hidden ? 'masked' : 'visible');
