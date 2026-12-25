import { ObjectId } from 'mongodb';
import type { Readable } from 'stream';
import type { Prisma, PrismaClient, SealedMessageCopy } from '@meeshy/shared/prisma/client';
import type { MessageSticker } from '@meeshy/shared/types/message-sticker';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { unsetOrNull } from '../../utils/prisma-unset';
import { hasValidSecretsKey, isSealedSecret, openSecret, sealSecret } from '../../utils/secret-at-rest';
import type { SharedPlace } from '../location/sharedPlace';
import {
  eraseEvidenceFolder,
  openEvidenceFile,
  pendingEvidenceFolders,
  placeEvidenceFolder,
  sealEvidenceFile,
  type ClearBytes,
} from './evidenceFiles';

/**
 * LE COFFRE DES MESSAGES GARDÉS (#26336) — le SEUL module qui lit ou écrit
 * `SealedMessageCopy`.
 *
 * Une copie est un document à part du message : la ligne `Message` est vidée à
 * côté d'elle, et aucune lecture ordinaire ne passe par ici. Le texte, le nom de
 * l'auteur et la clé de chaque fichier sont dans un seul bloc scellé par
 * `SECRETS_AT_REST_KEY`, lié à ce que la ligne dit d'elle-même : changer son
 * auteur, sa date ou son message dans la base la rend illisible, elle ne peut
 * donc pas accuser quelqu'un d'autre.
 *
 * Fail-closed dans les deux sens : sans clé, rien ne se scelle — même en
 * développement, où `sealSecret` tolère le clair —, et un bloc qui n'est pas
 * scellé ne s'ouvre pas.
 */

const log = enhancedLogger.child({ module: 'messageVault' });

export type Vault = {
  readonly prisma: Pick<PrismaClient, 'sealedMessageCopy'>;
  readonly uploadRoot: string;
  readonly erase?: typeof eraseEvidenceFolder;
};

export class VaultUnavailableError extends Error {
  constructor() {
    super('SECRETS_AT_REST_KEY is required to keep a message copy');
    this.name = 'VaultUnavailableError';
  }
}

export type CopyOrigin = 'lifetime' | 'report';

export type CopyBody = {
  readonly content: string;
  readonly language: string | null;
  readonly messageType: string;
  /** `agent` : écrit par l'assistant à la place de la personne. Une copie qui ne le dirait pas accuserait à tort. */
  readonly messageSource: string;
  readonly senderName: string | null;
  readonly place: SharedPlace | null;
  readonly sticker: MessageSticker | null;
  /** Ce qu'un sondage demandait. Jamais qui a voté quoi. */
  readonly poll: { readonly question: string; readonly options: readonly string[] } | null;
};

type FileDescription = {
  readonly name: string | null;
  readonly caption: string | null;
  readonly mimeType: string | null;
  readonly size: number;
};

/** `bytes` nul : le fichier n'est pas gardé (absent, illisible, ou plus gros que ce qu'une copie garde), et la copie le dit. */
export type FileToKeep = FileDescription & { readonly bytes: ClearBytes | null };

type CopyIdentity = Pick<SealedMessageCopy, 'messageId' | 'conversationId' | 'senderParticipantId' | 'senderUserId' | 'sentAt' | 'reportId' | 'proven'> & {
  readonly origin: CopyOrigin;
};

export type CopyToSeal = CopyIdentity & {
  /** Nul : gardée tant que le signalement est ouvert. */
  readonly destroyAfter: Date | null;
  readonly body: CopyBody;
  readonly files: readonly FileToKeep[];
};

export type KeptFile = FileDescription & { readonly kept: boolean };
export type OpenedCopy = CopyBody & { readonly files: readonly KeptFile[] };

type StoredFile = FileDescription & { readonly key: string | null };
type Payload = CopyBody & { readonly v: 1; readonly files: readonly StoredFile[] };

const contextOf = (row: Omit<CopyIdentity, 'origin'> & { readonly id: string; readonly origin: string }): string =>
  JSON.stringify([
    'SealedMessageCopy', row.id, row.messageId, row.conversationId, row.senderParticipantId, row.senderUserId ?? null,
    row.sentAt.toISOString(), row.origin, row.reportId ?? null, row.proven,
  ]);

const isDuplicate = (error: unknown): boolean => (error as { code?: string } | null)?.code === 'P2002';

const copyOf = ({ messageId, origin, reportId }: Pick<CopyIdentity, 'messageId' | 'origin' | 'reportId'>): Prisma.SealedMessageCopyWhereInput => ({
  messageId, origin, ...(reportId === null ? { AND: [unsetOrNull('reportId')] } : { reportId }),
});

async function sealFiles({ uploadRoot }: Vault, copyId: string, files: readonly FileToKeep[]): Promise<readonly StoredFile[]> {
  const stored: StoredFile[] = [];
  for (const [index, { bytes, ...described }] of files.entries()) {
    const sealed = bytes === null ? null : await sealEvidenceFile({ uploadRoot, copyId, index, source: bytes });
    stored.push({ ...described, size: sealed?.size ?? described.size, key: sealed?.key ?? null });
  }
  return stored;
}

/**
 * Écrit une copie, ou rend `already-kept` quand ce message a déjà la sienne —
 * une seconde passerelle, ou la reprise d'une passe interrompue. Les fichiers
 * d'abord, la ligne ensuite, leur place enfin : interrompu n'importe où,
 * `tidyVault` finit ou efface.
 */
export async function sealCopy(vault: Vault, { body, files, destroyAfter, ...identity }: CopyToSeal): Promise<'sealed' | 'already-kept'> {
  if (!hasValidSecretsKey()) throw new VaultUnavailableError();
  if (await vault.prisma.sealedMessageCopy.findFirst({ where: copyOf(identity), select: { id: true } })) return 'already-kept';

  const id = new ObjectId().toHexString();
  const erase = vault.erase ?? eraseEvidenceFolder;
  const stored = await sealFiles(vault, id, files).catch(async (error: unknown) => {
    await erase(vault.uploadRoot, id);
    throw error;
  });
  const payload: Payload = { v: 1, ...body, files: stored };
  try {
    await vault.prisma.sealedMessageCopy.create({
      data: {
        id, ...identity, destroyAfter,
        payload: sealSecret(JSON.stringify(payload), contextOf({ id, ...identity })),
        fileCount: stored.filter(({ key }) => key !== null).length,
      },
    });
  } catch (error) {
    if (!isDuplicate(error)) throw error;
    await erase(vault.uploadRoot, id);
    return 'already-kept';
  }
  await placeEvidenceFolder(vault.uploadRoot, id).catch((error: unknown) => log.warn('evidence folder left pending', { copyId: id, error }));
  return 'sealed';
}

function payloadOf(row: SealedMessageCopy): Payload {
  if (!isSealedSecret(row.payload)) throw new Error('message copy is not sealed');
  const payload = JSON.parse(openSecret(row.payload, contextOf(row))) as Payload;
  if (payload.v !== 1) throw new Error('message copy written in an unknown form');
  return payload;
}

/** Lève quand la copie ne s'ouvre pas : une preuve illisible se dit, elle ne se remplace pas par du vide. */
export function openCopy(row: SealedMessageCopy): OpenedCopy {
  const { v: _v, files, ...body } = payloadOf(row);
  return { ...body, files: files.map(({ key, ...file }) => ({ ...file, kept: key !== null })) };
}

export type OpenedCopyFile = FileDescription & { readonly stream: Readable };

export async function openCopyFile(
  { uploadRoot }: Vault,
  row: SealedMessageCopy,
  index: number,
  range?: { readonly start: number; readonly end: number },
): Promise<OpenedCopyFile | null> {
  const file = payloadOf(row).files[index];
  if (!file || file.key === null) return null;
  const { key, ...described } = file;
  return { ...described, stream: await openEvidenceFile({ uploadRoot, copyId: row.id, index, size: file.size, key, ...(range ? { range } : {}) }) };
}

/** Ce qu'une copie contient, prêt à être scellé dans une autre : ses fichiers se rouvrent un par un. */
export function contentsOf(vault: Vault, row: SealedMessageCopy): Pick<CopyToSeal, 'body' | 'files' | 'proven'> {
  const { files, ...body } = openCopy(row);
  return {
    body,
    proven: row.proven,
    files: files.map(({ kept, ...file }, index) => ({
      ...file,
      bytes: kept ? { size: file.size, open: async () => (await openCopyFile(vault, row, index))?.stream ?? null } : null,
    })),
  };
}

/** La copie que ce message a laissée à sa fin. */
export const lapsedCopyOf = ({ prisma }: Vault, messageId: string): Promise<SealedMessageCopy | null> =>
  prisma.sealedMessageCopy.findFirst({ where: copyOf({ messageId, origin: 'lifetime', reportId: null }) });

export type WrittenMessage = { readonly id: string; readonly createdAt: Date };

/** Les messages d'une conversation qui ont laissé une copie à leur fin, les plus récents d'abord. `senders` nul : de tout le monde. */
export async function lapsedMessagesOf({ prisma }: Vault, { conversationId, sentAt, senders, take }: {
  readonly conversationId: string;
  readonly sentAt: Prisma.DateTimeFilter;
  readonly senders: readonly string[] | null;
  readonly take: number;
}): Promise<readonly WrittenMessage[]> {
  const copies = await prisma.sealedMessageCopy.findMany({
    where: { conversationId, sentAt, origin: 'lifetime', ...(senders === null ? {} : { senderParticipantId: { in: [...senders] } }) },
    select: { messageId: true, sentAt: true },
    orderBy: { sentAt: 'desc' },
    take,
  });
  return copies.map((copy) => ({ id: copy.messageId, createdAt: copy.sentAt }));
}

const REPORT_COPIES_READ = 1000;

/** Les messages que ce signalement tient déjà. */
export const messagesOfReport = async ({ prisma }: Vault, reportId: string): Promise<ReadonlySet<string>> => {
  const copies = await prisma.sealedMessageCopy.findMany({ where: { reportId }, select: { messageId: true }, take: REPORT_COPIES_READ });
  return new Set(copies.map(({ messageId }) => messageId));
};

export const copiesOfReport = ({ prisma }: Vault, reportId: string): Promise<SealedMessageCopy[]> =>
  prisma.sealedMessageCopy.findMany({ where: { reportId }, orderBy: [{ sentAt: 'asc' }, { id: 'asc' }], take: REPORT_COPIES_READ });

/** Les signalements qui ont des copies, dans l'ordre de leur identifiant ; `destroyAfter` ne vaut que si toutes disent la même date. */
export type ReportCopies = { readonly reportId: string; readonly agreed: boolean; readonly destroyAfter: Date | null };

export async function reportsWithCopies(
  { prisma }: Vault,
  { after, take }: { readonly after: string | null; readonly take: number },
): Promise<readonly ReportCopies[]> {
  const groups = await prisma.sealedMessageCopy.groupBy({
    by: ['reportId'],
    where: { AND: [{ origin: 'report' }, ...(after === null ? [] : [{ reportId: { gt: after } }])] },
    _count: { _all: true, destroyAfter: true },
    _min: { destroyAfter: true },
    _max: { destroyAfter: true },
    orderBy: { reportId: 'asc' },
    take,
  });
  return groups.map(({ reportId, _count, _min, _max }) => ({
    reportId,
    agreed: _count.destroyAfter === 0 || (_count.destroyAfter === _count._all && _min.destroyAfter?.getTime() === _max.destroyAfter?.getTime()),
    destroyAfter: _max.destroyAfter,
  }));
}

export const setReportCopiesDeadline = async ({ prisma }: Vault, reportId: string, destroyAfter: Date | null): Promise<void> => {
  await prisma.sealedMessageCopy.updateMany({ where: { reportId }, data: { destroyAfter } });
};

export type Destruction = { readonly destroyed: number; readonly resisted: number };

/** Les fichiers d'abord, la ligne ensuite : tant qu'un octet résiste, la ligne qui le désigne reste, et la passe suivante reprend. */
async function destroyOne(vault: Vault, id: string): Promise<boolean> {
  try {
    await (vault.erase ?? eraseEvidenceFolder)(vault.uploadRoot, id);
    await vault.prisma.sealedMessageCopy.deleteMany({ where: { id } });
    return true;
  } catch (error) {
    log.error('message copy could not be destroyed', error, { copyId: id });
    return false;
  }
}

const PAGE = 200;

async function destroyAll(vault: Vault, where: Prisma.SealedMessageCopyWhereInput, isDue: (row: Pick<SealedMessageCopy, 'destroyAfter'>) => boolean): Promise<Destruction> {
  let total: Destruction = { destroyed: 0, resisted: 0 };
  let after: string | null = null;
  for (;;) {
    const page: { readonly id: string; readonly destroyAfter: Date | null }[] = await vault.prisma.sealedMessageCopy.findMany({
      where: { AND: [where, ...(after === null ? [] : [{ id: { gt: after } }])] },
      select: { id: true, destroyAfter: true },
      orderBy: { id: 'asc' },
      take: PAGE,
    });
    for (const row of page.filter(isDue)) {
      total = (await destroyOne(vault, row.id)) ? { ...total, destroyed: total.destroyed + 1 } : { ...total, resisted: total.resisted + 1 };
    }
    if (page.length < PAGE) return total;
    after = page[page.length - 1].id;
  }
}

/** Prisma range `null` avant toute date : la borne se dit en trois mots, et se relit en mémoire. */
export const destroyDueCopies = (vault: Vault, now: Date): Promise<Destruction> =>
  destroyAll(vault, { destroyAfter: { isSet: true, not: null, lte: now } }, ({ destroyAfter }) => destroyAfter !== null && destroyAfter <= now);

/** L'échéance d'abord : ce qui résiste maintenant revient à chaque passe de `destroyDueCopies`. */
async function destroyNow(vault: Vault, where: Prisma.SealedMessageCopyWhereInput, now: Date): Promise<Destruction> {
  await vault.prisma.sealedMessageCopy.updateMany({ where, data: { destroyAfter: now } });
  return destroyAll(vault, where, () => true);
}

/** Les copies des messages échus d'une personne. Ce qu'un signalement a pris reste, avec le signalement. */
export const destroyLapsedCopiesOf = (vault: Vault, senderUserId: string, now: Date = new Date()): Promise<Destruction> =>
  destroyNow(vault, { senderUserId, origin: 'lifetime' }, now);

export const destroyReportCopies = (vault: Vault, reportId: string, now: Date = new Date()): Promise<Destruction> => destroyNow(vault, { reportId }, now);

const ORPHAN_AFTER_MS = 60 * 60 * 1000;

/** Finit ce qu'un arrêt a coupé : un dossier dont la ligne existe prend sa place, un dossier sans ligne part au bout d'une heure. */
export async function tidyVault(vault: Vault, now: Date): Promise<void> {
  for (const { copyId, since } of await pendingEvidenceFolders(vault.uploadRoot)) {
    const row = await vault.prisma.sealedMessageCopy.findUnique({ where: { id: copyId }, select: { id: true } });
    if (row) await placeEvidenceFolder(vault.uploadRoot, copyId);
    else if (now.getTime() - since.getTime() >= ORPHAN_AFTER_MS) await (vault.erase ?? eraseEvidenceFolder)(vault.uploadRoot, copyId);
  }
}
