import { AUDIO_KINDS, parseDeclaredOrigin, type AudioKind, type DeclarableOrigin } from '@meeshy/shared/types/content-origin';

import { isEndToEndMode, mayPersistConversationContent } from '@/lib/end-to-end-regime-ledger';
import { isStorageQuotaError } from '@/lib/storage-quota';

import { pendingAttachmentOf, type PendingAttachment } from './attachments';
import { isProtectedComposition, type ComposeProtection } from './compose-protection';
import type { DeviceRecords } from './device-records';

/**
 * **LES PIÈCES DU BROUILLON D'UNE CONVERSATION** (#24425) — jumeau web de
 * `MessageDraftMediaStore.swift` : une photo choisie puis la page rechargée
 * revient dans le plateau, à son rang, avec les octets EXACTS choisis.
 *
 * - **Une seule base.** Les pièces entrent dans la base des envois
 *   (`device-records.ts`), qui garde déjà les `File` de la file d'envoi et du
 *   studio : IndexedDB range le fichier lui-même (structured clone), rien n'est
 *   ré-encodé ni à l'écriture ni au retour.
 * - **Une clé par (lecteur, conversation)**, la portée `u_<id>` des brouillons
 *   (`draft-store.ts`) : les pièces d'un compte ne se lisent jamais sous un
 *   autre (#19626). Un INDEX par lecteur tient le poids de chacun de ses
 *   brouillons : la borne du compte s'y lit, la déconnexion y trouve tout ce
 *   qu'elle efface. Il s'écrit AVANT le brouillon : une écriture coupée laisse
 *   au pire une entrée de trop, jamais une pièce qu'aucune purge ne trouverait.
 * - **Fail-closed** (#18991) : conversation fermée au clair (servie ou apprise
 *   e2ee) ou composition protégée (éphémère, vue unique, flou) ⇒ rien d'écrit,
 *   et ce qui était rangé s'efface. Un lecteur qui n'est plus connecté n'écrit
 *   rien non plus, mais son brouillon reste : un rangement en vol au moment
 *   d'un changement de compte n'efface pas celui du compte quitté (la
 *   déconnexion, elle, purge par `forgetScope`).
 * - **Borné.** Au-delà de la borne d'un brouillon ou du compte, ou quand le
 *   navigateur est plein, rien de partiel ne reste et l'appelant le DIT.
 *   Sans IndexedDB (navigation privée), rien ne lève : les pièces restent en
 *   mémoire comme avant ce lot.
 */
const MEBIBYTE = 1024 * 1024;

export const DRAFT_PIECES_MAX_BYTES = 100 * MEBIBYTE;
export const DRAFT_PIECES_ACCOUNT_MAX_BYTES = 250 * MEBIBYTE;

export const draftPiecesRecordKey = (scope: string, conversationId: string): string => `composer-draft-pieces:${scope}:${conversationId}`;
export const draftPiecesIndexKey = (scope: string): string => `composer-draft-pieces-index:${scope}`;

/**
 * `kept` : rangé (ou rien à ranger) · `withheld` : gardé en mémoire par la garde, le disque n'en porte plus rien ·
 * `too-heavy` : borne ou quota, le disque n'en porte plus rien · `unavailable` : rien d'écrit et le disque est
 * INCONNU (aucun IndexedDB, ou un lecteur qui n'est plus connecté et dont le brouillon reste tel qu'il l'a laissé).
 */
export type DraftPiecesOutcome = 'kept' | 'withheld' | 'too-heavy' | 'unavailable';

export type DraftPiecesGuard = {
  readonly protection: ComposeProtection;
  /** Le régime SERVI de la conversation : `e2ee` la ferme au clair avant même que le registre l'ait apprise. */
  readonly servedMode?: string | null;
};

export type DraftPiecesStore = {
  /** Une conversation fermée au clair ne rend rien, et ce qui était rangé avant s'efface. */
  readonly load: (scope: string, conversationId: string, guard?: Pick<DraftPiecesGuard, 'servedMode'>) => Promise<readonly PendingAttachment[]>;
  readonly save: (scope: string, conversationId: string, pieces: readonly PendingAttachment[], guard: DraftPiecesGuard) => Promise<DraftPiecesOutcome>;
  /** La déconnexion ou le retrait du compte : toutes ses pièces quittent l'appareil. */
  readonly forgetScope: (scope: string) => Promise<void>;
};

type StoredPiece = {
  readonly file: File;
  readonly durationMs?: number;
  readonly origin?: DeclarableOrigin;
  readonly audioKind?: AudioKind;
  readonly voicemailCallId?: string;
};

type StoredDraft = { readonly v: 1; readonly pieces: readonly StoredPiece[] };

type StoredIndex = Readonly<Record<string, number>>;

const storedOf = (piece: PendingAttachment): StoredPiece => ({
  file: piece.file,
  ...(piece.durationMs === undefined ? {} : { durationMs: piece.durationMs }),
  ...(piece.origin === undefined ? {} : { origin: piece.origin }),
  ...(piece.audioKind === undefined ? {} : { audioKind: piece.audioKind }),
  ...(piece.voicemailCallId === undefined ? {} : { voicemailCallId: piece.voicemailCallId }),
});

const isAudioKind = (value: unknown): value is AudioKind => AUDIO_KINDS.some((kind) => kind === value);

const revived = (row: unknown): PendingAttachment | null => {
  if (typeof row !== 'object' || row === null) return null;
  const raw = row as Record<string, unknown>;
  if (!(raw['file'] instanceof File)) return null;
  const origin = parseDeclaredOrigin(raw['origin']);
  const durationMs = raw['durationMs'];
  const voicemailCallId = raw['voicemailCallId'];
  return pendingAttachmentOf(raw['file'], {
    ...(typeof durationMs === 'number' && Number.isFinite(durationMs) ? { durationMs } : {}),
    ...(origin === null ? {} : { origin }),
    ...(isAudioKind(raw['audioKind']) ? { audioKind: raw['audioKind'] } : {}),
    ...(typeof voicemailCallId === 'string' ? { voicemailCallId } : {}),
  });
};

const piecesOf = (value: unknown): readonly PendingAttachment[] => {
  if (typeof value !== 'object' || value === null) return [];
  const rows = (value as Record<string, unknown>)['pieces'];
  if (!Array.isArray(rows)) return [];
  return rows.map(revived).filter((piece): piece is PendingAttachment => piece !== null);
};

const indexOf = (value: unknown): StoredIndex => {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return {};
  return Object.fromEntries(Object.entries(value).filter((entry): entry is [string, number] => typeof entry[1] === 'number' && Number.isFinite(entry[1])));
};

const weightOf = (pieces: readonly PendingAttachment[]): number => pieces.reduce((sum, piece) => sum + piece.file.size, 0);

export function createDraftPiecesStore(params: {
  readonly records: DeviceRecords;
  readonly mayPersist?: (conversationId: string) => boolean;
  /** Un brouillon ne s'écrit que pour son lecteur CONNECTÉ ; effacer reste toujours permis. */
  readonly mayWrite?: (scope: string) => boolean;
  readonly limits?: { readonly draftBytes: number; readonly accountBytes: number };
}): DraftPiecesStore {
  const { records, mayPersist = mayPersistConversationContent, mayWrite = () => true } = params;
  const limits = params.limits ?? { draftBytes: DRAFT_PIECES_MAX_BYTES, accountBytes: DRAFT_PIECES_ACCOUNT_MAX_BYTES };
  let chain: Promise<unknown> = Promise.resolve();

  /* Une opération à la fois : l'index se lit et se réécrit sans qu'une autre s'intercale. */
  const serial = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = chain.then(work);
    chain = run.catch(() => undefined);
    return run;
  };

  const readIndex = async (scope: string): Promise<StoredIndex> => indexOf(await records.load(draftPiecesIndexKey(scope)));

  const writeIndex = (scope: string, index: StoredIndex): Promise<void> =>
    records.save(draftPiecesIndexKey(scope), Object.keys(index).length === 0 ? undefined : index);

  const erase = async (scope: string, conversationId: string): Promise<void> => {
    await records.save(draftPiecesRecordKey(scope, conversationId), undefined);
    const { [conversationId]: _gone, ...rest } = await readIndex(scope);
    await writeIndex(scope, rest);
  };

  const sealed = (conversationId: string, servedMode: string | null | undefined): boolean => isEndToEndMode(servedMode) || !mayPersist(conversationId);

  const shut = (conversationId: string, guard: DraftPiecesGuard): boolean => sealed(conversationId, guard.servedMode) || isProtectedComposition(guard.protection);

  const keep = async (scope: string, conversationId: string, pieces: readonly PendingAttachment[]): Promise<DraftPiecesOutcome> => {
    const weight = weightOf(pieces);
    const { [conversationId]: _previous, ...others } = await readIndex(scope);
    const elsewhere = Object.values(others).reduce((sum, bytes) => sum + bytes, 0);
    if (weight > limits.draftBytes || elsewhere + weight > limits.accountBytes) {
      await erase(scope, conversationId);
      return 'too-heavy';
    }
    await writeIndex(scope, { ...others, [conversationId]: weight });
    const draft: StoredDraft = { v: 1, pieces: pieces.map(storedOf) };
    await records.save(draftPiecesRecordKey(scope, conversationId), draft);
    return 'kept';
  };

  const save = (scope: string, conversationId: string, pieces: readonly PendingAttachment[], guard: DraftPiecesGuard): Promise<DraftPiecesOutcome> =>
    serial(async () => {
      try {
        if (pieces.length === 0) return await erase(scope, conversationId).then((): DraftPiecesOutcome => 'kept');
        /* Un lecteur qui n'est plus connecté (déconnexion, autre compte) : rien d'écrit, et son brouillon reste tel qu'il l'a laissé. */
        if (!mayWrite(scope)) return 'unavailable';
        if (shut(conversationId, guard)) return await erase(scope, conversationId).then((): DraftPiecesOutcome => 'withheld');
        return await keep(scope, conversationId, pieces);
      } catch (error) {
        if (!isStorageQuotaError(error)) return 'unavailable';
        await erase(scope, conversationId).catch(() => undefined);
        return 'too-heavy';
      }
    });

  const load = (scope: string, conversationId: string, guard?: Pick<DraftPiecesGuard, 'servedMode'>): Promise<readonly PendingAttachment[]> =>
    serial(async () => {
      if (!sealed(conversationId, guard?.servedMode)) return piecesOf(await records.load(draftPiecesRecordKey(scope, conversationId)).catch(() => undefined));
      await erase(scope, conversationId).catch(() => undefined);
      return [];
    });

  const forgetScope = (scope: string): Promise<void> =>
    serial(async () => {
      const index = await readIndex(scope).catch((): StoredIndex => ({}));
      await Promise.all(Object.keys(index).map((conversationId) => records.save(draftPiecesRecordKey(scope, conversationId), undefined)));
      await records.save(draftPiecesIndexKey(scope), undefined);
    }).catch(() => undefined);

  return { load, save, forgetScope };
}
