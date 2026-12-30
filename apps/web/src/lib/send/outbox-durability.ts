import type { QueryClient } from '@tanstack/react-query';
import type { StoreApi } from 'zustand/vanilla';

import { attachmentDefaults } from '@/lib/api/fixtures-base';
import type { ApiFailure } from '@/lib/api/http';
import { whileHeld } from '@/lib/api/identity-bound';
import type { MessagesInfiniteData } from '@/lib/api/messages-pages';
import type { Attachment, Message } from '@/lib/api/types';
import { E2EE_PLAINTEXT_WITHHELD, mayPersistConversationContent } from '@/lib/end-to-end-regime-ledger';

import { retirePreviewUrl } from './attachment-preview-url';
import { attachmentPreviewOf, isMemoryOnly } from './attachments';
import { acrossTabs, LEASE_MS, within, type AcrossTabs } from './across-tabs';
import type { DeviceBase } from './device-records';
import { withoutMemoryOnlyDetail } from '@/lib/api/ephemeral-cache';
import type { OutboxEntry, OutboxState } from './outbox-store';
import { eraseStoredOutbox, followOutbox, type OutboxFollower, type StoredOutbox, type StoredSend } from './outbox-records';
import { retrySend, UPLOAD_PARTIAL, type SendDeps } from './perform-send';
import { retryLater, type Schedule } from './retry-later';
import { SEND_CANCELLED } from './send-cancel';

/**
 * LA FILE DES ENVOIS DU FIL, DURABLE (#14698, jumelle web de #14696) — l'outbox
 * reste le magasin en mémoire que lisent les bulles (`outbox-store.ts`) ; ce
 * module lui ajoute ce que l'appareil hors ligne exige :
 *
 * - **Elle survit au redémarrage.** Chaque changement écrit les envois du
 *   compte ACTIF dans la base des envois (`device-records.ts`, IndexedDB garde
 *   les `File`). Au lancement, ils reviennent sous leur MÊME `clientMessageId`,
 *   leur aperçu reconstruit depuis le fichier (une URL `blob:` ne survit pas à
 *   l'onglet). Un envoi qui était en vol à la fermeture revient en file.
 * - **Elle part dans l'ordre au retour du réseau.** `flush` rejoue, en FIFO
 *   toutes conversations confondues, ce qui n'a jamais atteint la passerelle
 *   (posé hors ligne, ou coupé en route) ; il s'arrête à la première coupure
 *   et garde le reste à sa place. Un refus tranché (4xx) ou une erreur serveur
 *   ne se rejoue pas seul : la bulle garde son « Réessayer ».
 * - **Elle n'appartient qu'à son compte.** Rien ne s'écrit sous un compte dont
 *   la file n'a pas encore été relue, donc changer de compte n'efface jamais
 *   celle du précédent.
 * - **Elle est à tous les onglets du compte** (#8682) : une ligne par message
 *   (`outbox-records.ts`), et un message ne se rejoue que sous SON verrou
 *   (`across-tabs.ts`), une fois sa ligne relue. Pris ailleurs, il retient la
 *   suite de SA conversation : l'ordre du fil ne dépend pas de l'onglet le plus
 *   rapide. Le retour du réseau relit l'appareil : ce qu'un onglet fermé y a
 *   laissé part du premier qui reste.
 */

export type OutboxDurability = {
  /** Relit la file du compte actif et la rejoue si le réseau répond. */
  readonly start: () => Promise<void>;
  /** Le réseau est revenu : relit l'appareil, puis rejoue, dans l'ordre, ce qui attendait. */
  readonly flush: () => Promise<void>;
  /** Le compte quitte l'appareil : sa file aussi. */
  readonly forget: (viewerId: string) => Promise<void>;
  /** TÉMOIN — les écritures en cours sont faites. */
  readonly settled: () => Promise<void>;
};

/**
 * LES REFUS FRAPPÉS LOCALEMENT, PAR LEUR CODE (#20223).
 *
 * `status: 0` veut dire « aucune réponse HTTP », ce que la file lit — à raison —
 * comme « la requête n'a jamais atteint le serveur, rejoue-la ». Deux refus
 * empruntent cette forme SANS avoir fait de requête, et ils sont DÉTERMINISTES :
 * la tentative suivante relit le même état et refuse à l'identique.
 *
 * Une LISTE BLANCHE de codes, jamais une heuristique sur le texte : une
 * coupure réseau n'a pas de code, et c'est ce qui la distingue. Le resserrement
 * ne vide pas la classe de rejeu, il en retire ce qui ne peut pas aboutir.
 *
 * Et ce n'est pas une politesse d'affichage : sans ce tri, `replay` s'ARRÊTE
 * sur un tel refus (`stillCutOff`) et abandonne tous les envois derrière lui,
 * toutes conversations confondues. Tant que l'ordre se lisait sur l'horloge de
 * tentative, la réécriture de celle-ci renvoyait le bloqueur en queue de file
 * et la file finissait par avancer — c'est le DÉSORDRE qui la débloquait. En
 * stabilisant la clé d'ordre, le même lot DOIT retirer le bloqueur, sinon il
 * fige en tête pour toujours ce que le défaut précédent faisait glisser.
 */
const LOCAL_REFUSAL_CODES: ReadonlySet<string> = new Set([E2EE_PLAINTEXT_WITHHELD, UPLOAD_PARTIAL, SEND_CANCELLED]);

const refusedLocally = (entry: OutboxEntry): boolean =>
  entry.lastError?.code !== undefined && LOCAL_REFUSAL_CODES.has(entry.lastError.code);

const neverReachedServer = (entry: OutboxEntry): boolean =>
  entry.delivery === 'failed'
  && (entry.lastError === undefined || (entry.lastError.status === 0 && !refusedLocally(entry)));

/**
 * L'HORLOGE DE COMPOSITION — la clé d'ordre de la file (#20223).
 *
 * `startedAt` est l'horloge de la tentative COURANTE (`outbox-store.ts`), que
 * `markPending` réécrit à chaque rejeu : s'en servir pour trier faisait passer
 * devant le message composé APRÈS, dès qu'un premier rejeu échouait — et
 * l'inversion survivait au redémarrage, la valeur réécrite étant persistée.
 *
 * `message.createdAt` est posée UNE fois par `localMessageOf` et le magasin ne
 * la touche jamais (il n'écrit que `delivery`, `startedAt`, `attempts`,
 * `lastError`, `upload` ; une entrée confirmée est RETIRÉE). C'est la même clé
 * que la jumelle iOS, qui trie par `Column("createdAt").asc` et exclut
 * explicitement `createdAt` des colonnes qu'une tentative réécrit
 * (`OutboxFlusher.attemptStateColumns`).
 *
 * Normalisée, parce que la valeur traverse IndexedDB : une `Date` en mémoire,
 * et un repli sur l'horloge de tentative pour toute ligne restaurée dont la
 * valeur ne se lit pas — mieux vaut l'ordre d'avant que pas d'ordre.
 */
const composedAt = (entry: OutboxEntry): number => {
  const composed = new Date(entry.message.createdAt as unknown as string | number | Date).getTime();
  return Number.isFinite(composed) ? composed : entry.startedAt;
};

const byComposition = (a: OutboxEntry, b: OutboxEntry): number => composedAt(a) - composedAt(b);

export const queuedSendsInOrder = (state: OutboxState): readonly { readonly conversationId: string; readonly entry: OutboxEntry }[] =>
  Object.entries(state.entries)
    .flatMap(([conversationId, entries]) => entries.filter(neverReachedServer).map((entry) => ({ conversationId, entry })))
    .sort((a, b) => byComposition(a.entry, b.entry));

/**
 * RIEN D'UNE PIÈCE DU KERNEL NE S'ÉCRIT, OÙ QU'ELLE SOIT (#24421) : la bulle, le message cité, la citation de la citation. La
 * copie structurée d'IndexedDB n'a pas de passe de sérialisation : l'entrée se parcourt avant d'y aller, fichiers et dates tels quels.
 */
const withoutKernelDetail = <T,>(value: T): T => undetailed(value) as T;
const undetailed = (value: unknown): unknown => {
  if (Array.isArray(value)) return value.map(undetailed);
  if (typeof value !== 'object' || value === null || Object.getPrototypeOf(value) !== Object.prototype) return value;
  if ((value as { readonly memoryOnly?: unknown }).memoryOnly === true) return { ...attachmentDefaults, ...(withoutMemoryOnlyDetail(value) as object), memoryOnly: true };
  return Object.fromEntries(Object.entries(value).map(([key, inner]) => [key, undetailed(inner)]));
};

/** Les aperçus se refont depuis les fichiers rangés — et seulement alors. */
const rebuildsPreviews = (entry: OutboxEntry): boolean =>
  entry.upload !== undefined && entry.upload.files.length > 0 && entry.upload.files.length >= (entry.message.attachments?.length ?? 0);

/** Une adresse `blob:` meurt avec son onglet : la place de la pièce reste, sans image cassée. */
const placesOf = (attachments: readonly Attachment[]): readonly Attachment[] =>
  attachments.map((preview) => (preview.fileUrl.startsWith('blob:') ? { ...preview, fileUrl: '' } : preview));

const revivedPieces = (entry: OutboxEntry): Pick<OutboxEntry['message'], 'attachments'> => {
  const { message, upload } = entry;
  if (upload !== undefined && rebuildsPreviews(entry)) return { attachments: upload.files.map(attachmentPreviewOf) };
  return message.attachments === undefined ? {} : { attachments: placesOf(message.attachments) };
};

const revived = (entry: OutboxEntry): OutboxEntry => ({ ...entry, delivery: 'failed', message: { ...entry.message, ...revivedPieces(entry) } });

const PIECES_GONE: ApiFailure = { ok: false, status: 0, error: 'Pièces jointes introuvables pour cet envoi', code: UPLOAD_PARTIAL };

/**
 * CE QUI S'ÉCRIT D'UN ENVOI — une règle, pas un compte de tours : un message qui DÉCLARE des pièces garde leur place sur
 * l'appareil tant que rien ne permet de les refaire. C'est cette place qui interdit l'envoi du texte seul (`uploadPhase`).
 * Une pièce du Kernel ne s'écrit pas (#24421) : fermé avant de partir, l'envoi revient NON ENVOYÉ, texte et place seulement.
 */
const storable = (entry: OutboxEntry): OutboxEntry => {
  if (entry.upload?.files.some(isMemoryOnly) === true) {
    const { upload: _files, ...rest } = entry;
    return { ...rest, delivery: 'failed', lastError: PIECES_GONE };
  }
  if (!rebuildsPreviews(entry)) return entry;
  const { attachments: _previews, ...message } = entry.message;
  return { ...entry, message };
};

const sendsOf = (state: OutboxState, mayPersist: (conversationId: string) => boolean): readonly StoredSend[] =>
  Object.entries(state.entries)
    .filter(([conversationId]) => mayPersist(conversationId))
    .flatMap(([conversationId, entries]) => entries.map((entry) => ({ conversationId, entry })));

const writtenOf = (entry: OutboxEntry): OutboxEntry => withoutKernelDetail(storable(entry));

const merged = (state: OutboxState, stored: StoredOutbox): OutboxState['entries'] =>
  Object.entries(stored).reduce<OutboxState['entries']>((entries, [conversationId, rows]) => {
    const present = new Set((entries[conversationId] ?? []).map((entry) => entry.message.clientMessageId));
    const missing = rows.filter((entry) => !present.has(entry.message.clientMessageId)).map(revived);
    if (missing.length === 0) return entries;
    const next = [...missing, ...(entries[conversationId] ?? [])].sort(byComposition);
    return { ...entries, [conversationId]: next };
  }, state.entries);

const stillCutOff = (outbox: StoreApi<OutboxState>, conversationId: string, clientMessageId: string): boolean => {
  const entry = outbox.getState().entries[conversationId]?.find((e) => e.message.clientMessageId === clientMessageId);
  return entry !== undefined && neverReachedServer(entry);
};

const isPending = (entry: OutboxEntry): boolean => entry.delivery === 'pending';

const lockOf = (clientMessageId: string): string => `meeshy.outbox:${clientMessageId}`;

/** Ce que d'autres onglets envoient ; `leaseEndsIn` : sans Web Locks, le bail d'un onglet mort finit au plus tard là. */
type Elsewhere = { readonly ids: ReadonlySet<string>; readonly conversations: ReadonlySet<string>; readonly leaseEndsIn: number };
const NOWHERE_ELSE: Elsewhere = { ids: new Set(), conversations: new Set(), leaseEndsIn: Number.POSITIVE_INFINITY };
/** Le bail se prend juste après l'horloge de l'envoi. */
const LEASE_MARGIN_MS = 1_000;

const isThreadKey = (key: readonly unknown[]): boolean => key[0] === 'conversations' && key[2] === 'messages';

/** Les clés d'envoi que le SERVEUR a redites à leur auteur — jamais celles d'une bulle locale, dont l'id est la clé. */
const servedClientIds = (data: unknown): readonly string[] => {
  const pages = (data as MessagesInfiniteData | undefined)?.pages;
  if (!Array.isArray(pages)) return [];
  return (pages as MessagesInfiniteData['pages']).flatMap((page) =>
    (page.messages as readonly (Message & { readonly clientMessageId?: string | null })[]).flatMap(({ id, clientMessageId }) =>
      typeof clientMessageId === 'string' && clientMessageId !== id ? [clientMessageId] : [],
    ),
  );
};

/** Les adresses qu'une rangée du fil porte encore : à l'accusé, elle garde l'aperçu local jusqu'à l'écho du serveur. */
const shownUrls = (data: unknown): ReadonlySet<string> => {
  const pages = (data as MessagesInfiniteData | undefined)?.pages;
  if (!Array.isArray(pages)) return new Set();
  return new Set((pages as MessagesInfiniteData['pages']).flatMap((page) => page.messages.flatMap(({ attachments }) => (attachments ?? []).map(({ fileUrl }) => fileUrl))));
};

/**
 * LE FIL SERVI FAIT FOI (#24421) — accepté par le serveur, sa réponse perdue avec l'onglet, un envoi revient « non envoyé » alors
 * que son message est dans le fil. Dès que le serveur redit son `clientMessageId`, la file l'oublie.
 * Son aperçu ne se rend que si le fil ne le montre plus : l'accusé précède souvent l'écho. D'ici là, son adresse est DUE.
 */
function settleServed(outbox: StoreApi<OutboxState>, data: unknown): readonly string[] {
  const waiting = Object.entries(outbox.getState().entries).flatMap(([conversationId, entries]) => entries.map(({ message }) => ({ conversationId, message })));
  if (waiting.length === 0) return [];
  const served = new Set(servedClientIds(data));
  const shown = shownUrls(data);
  const settled = waiting.filter(({ message }) => served.has(message.clientMessageId));
  settled.forEach(({ conversationId, message }) => outbox.getState().remove(conversationId, message.clientMessageId));
  const previews = settled.flatMap(({ message }) => (message.attachments ?? []).map(({ fileUrl }) => fileUrl));
  previews.filter((url) => !shown.has(url)).forEach(retirePreviewUrl);
  return previews.filter((url) => shown.has(url));
}

function followServedThreads(outbox: StoreApi<OutboxState>, queryClient: QueryClient): () => void {
  const cache = queryClient.getQueryCache();
  const due = new Map<string, ReadonlySet<string>>();
  return cache.subscribe((event) => {
    if (event.type !== 'updated' || event.action.type !== 'success' || !isThreadKey(event.query.queryKey)) return;
    const { queryHash, state } = event.query;
    const owed = [...(due.get(queryHash) ?? []), ...settleServed(outbox, state.data)];
    if (owed.length === 0) return;
    const shown = shownUrls(state.data);
    owed.filter((url) => !shown.has(url)).forEach(retirePreviewUrl);
    const left = owed.filter((url) => shown.has(url));
    if (left.length === 0) due.delete(queryHash);
    else due.set(queryHash, new Set(left));
  });
}

const settleCached = (outbox: StoreApi<OutboxState>, queryClient: QueryClient): void =>
  queryClient.getQueryCache().getAll().filter(({ queryKey }) => isThreadKey(queryKey)).forEach(({ state }) => settleServed(outbox, state.data));

export function createOutboxDurability(params: {
  readonly outbox: StoreApi<OutboxState>;
  readonly records: DeviceBase;
  readonly activeViewer: () => string | null;
  /** Lu à chaque rejeu : `online` est celui de l'instant. */
  readonly deps: () => SendDeps;
  /**
   * L'ENVOI EN FILE D'UNE CONVERSATION FERMÉE AU CLAIR RESTE EN MÉMOIRE
   * (#18991) : il portera un jour un clair que le serveur ne lit pas, et
   * IndexedDB survit à la session. Défaut : la garde unique du régime.
   */
  readonly mayPersist?: (conversationId: string) => boolean;
  /** Le cache des fils : un envoi que le serveur y redit quitte la file. */
  readonly threads?: QueryClient;
  /** Un message à la fois entre les onglets — `navigator.locks`, sinon le bail de l'appareil. */
  readonly acrossTabs?: AcrossTabs;
  /** TÉMOIN — la relance de ce qu'un autre onglet jouait. */
  readonly schedule?: Schedule;
}): OutboxDurability {
  const { outbox, records, activeViewer, threads, mayPersist = mayPersistConversationContent } = params;
  const exclusively = params.acrossTabs ?? acrossTabs(records.leases === undefined ? {} : { leases: records.leases });
  /** La file du compte dont tout a été relu : rien ne s'écrit avant. */
  let held: OutboxFollower | null = null;
  let writing: Promise<void> = Promise.resolve();
  let replaying: { readonly owner: SendDeps['owner']; readonly done: Promise<void> } | null = null;
  let following: (() => void) | null = null;
  let playedElsewhere = false;
  let behindOwn = false;
  const later = retryLater(() => void flush(), params.schedule);
  const holding = (): string | null => held?.viewerId ?? null;

  const write = (work: () => Promise<void>): void => {
    writing = writing.then(work).catch(() => undefined);
  };

  const follow = (state: OutboxState): void => {
    if (held === null || held.viewerId !== activeViewer()) return;
    held.follow(sendsOf(state, mayPersist)).forEach(write);
  };
  outbox.subscribe(follow);

  /**
   * UN ENVOI TIENT SON VERROU DÈS LE PREMIER ENVOI (#8682) — du geste jusqu'à ce que sa ligne soit à jour sur l'appareil.
   * Une ligne « en vol » dont le verrou est libre est donc celle d'un onglet mort ou rechargé : elle repart aussitôt. Ce
   * que le rejeu joue tient déjà le sien (`replayed`).
   */
  const replayed = new Set<string>();
  const flying = new Map<string, { readonly land: () => void; readonly done: Promise<void> }>();
  const hold = (id: string): void => {
    let land = (): void => undefined;
    const release = new Promise<void>((resolve) => (land = resolve)).then(() => within(writing, undefined));
    const done = exclusively(lockOf(id), () => release)
      .then((held) => (held ? undefined : release), () => release)
      .then(() => {
        flying.delete(id);
        holdFlying(outbox.getState());
        if (!behindOwn) return;
        behindOwn = false;
        void (replaying?.done ?? Promise.resolve()).then(flush);
      });
    flying.set(id, { land, done });
  };
  const holdFlying = (state: OutboxState): void => {
    const pending = new Set(Object.values(state.entries).flatMap((entries) => entries.filter(isPending).map(({ message }) => message.clientMessageId)));
    flying.forEach(({ land }, id) => (pending.has(id) ? undefined : land()));
    pending.forEach((id) => (flying.has(id) || replayed.has(id) ? undefined : hold(id)));
  };
  outbox.subscribe(holdFlying);

  /** Ce qui vient d'être relu entre en mémoire sans se réécrire. */
  const adopt = (reading: OutboxFollower, stored: StoredOutbox | undefined): void => {
    held = null;
    if (stored !== undefined) outbox.setState((state) => ({ entries: merged(state, stored) }));
    reading.settle(outbox.getState());
    held = reading;
    follow(outbox.getState());
    if (threads !== undefined) settleCached(outbox, threads);
  };

  /** Les envois qu'un autre onglet joue en ce moment : leur conversation les attend, l'ordre du fil en dépend. */
  const playedByOthers = async (stored: StoredOutbox | undefined): Promise<Elsewhere> => {
    const pending = Object.entries(stored ?? {}).flatMap(([conversationId, rows]) => rows.filter((entry) => isPending(entry) && !flying.has(entry.message.clientMessageId)).map((entry) => ({ conversationId, entry })));
    const free = await Promise.all(pending.map(({ entry }) => exclusively(lockOf(entry.message.clientMessageId), async () => undefined).catch(() => true)));
    const taken = pending.filter((_send, index) => free[index] === false);
    return {
      ids: new Set(taken.map(({ entry }) => entry.message.clientMessageId)),
      conversations: new Set(taken.map(({ conversationId }) => conversationId)),
      leaseEndsIn: Math.min(...taken.map(({ entry }) => entry.startedAt + LEASE_MS - Date.now()).filter((left) => left > 0)) + LEASE_MARGIN_MS,
    };
  };

  /* Un onglet fermé a pu laisser un message depuis la dernière lecture (#8682). */
  const catchUp = async (): Promise<Elsewhere> => {
    const reading = held;
    if (reading === null) return NOWHERE_ELSE;
    await within(writing, undefined);
    const stored = await within(reading.load(), undefined);
    if (stored === undefined || held !== reading || activeViewer() !== reading.viewerId) return NOWHERE_ELSE;
    const elsewhere = await playedByOthers(stored);
    if (held !== reading || activeViewer() !== reading.viewerId) return NOWHERE_ELSE;
    const known = new Set(Object.values(outbox.getState().entries).flatMap((entries) => entries.map(({ message }) => message.clientMessageId)));
    const arrived = Object.entries(stored)
      .map(([id, rows]) => [id, rows.filter((entry) => !known.has(entry.message.clientMessageId) && !elsewhere.ids.has(entry.message.clientMessageId))] as const)
      .filter(([, rows]) => rows.length > 0);
    if (arrived.length > 0) adopt(reading, Object.fromEntries(arrived));
    return elsewhere;
  };

  /* Sous son verrou, sa ligne relue. `elsewhere` : un autre onglet le joue, et la suite de SA conversation l'attend. */
  const replayOne = async (conversationId: string, clientMessageId: string, deps: SendDeps): Promise<'next' | 'stop' | 'elsewhere'> => {
    const turn = { goesOn: true };
    await flying.get(clientMessageId)?.done;
    replayed.add(clientMessageId);
    const played = await exclusively(lockOf(clientMessageId), async () => {
      if (held !== null && !(await within(held.holds(clientMessageId), true))) {
        outbox.getState().discard(conversationId, clientMessageId);
        return;
      }
      turn.goesOn = (await whileHeld(retrySend({ conversationId, clientMessageId, deps }), deps.owner)) && !stillCutOff(outbox, conversationId, clientMessageId);
      await within(writing, undefined);
    }).finally(() => replayed.delete(clientMessageId));
    if (!turn.goesOn) return 'stop';
    return played ? 'next' : 'elsewhere';
  };

  /* La réponse d'un compte parti ne se règle jamais : son rejeu finit avec lui, et la suite lui reste (#8682). */
  const replay = async (owner: SendDeps['owner'], elsewhere: Elsewhere): Promise<void> => {
    const waiting = new Set(elsewhere.conversations);
    if (waiting.size > 0) playedElsewhere = true;
    for (const { conversationId, entry } of queuedSendsInOrder(outbox.getState())) {
      if (waiting.has(conversationId)) continue;
      /* Mon propre envoi, encore en vol, a été écrit avant : la suite part à son atterrissage. */
      if (outbox.getState().entries[conversationId]?.some((other) => isPending(other) && byComposition(other, entry) < 0) === true) {
        behindOwn = true;
        waiting.add(conversationId);
        continue;
      }
      const deps = { ...params.deps(), ...(owner === undefined ? {} : { owner }) };
      if (!deps.online || owner?.held() === false) return;
      const outcome = await replayOne(conversationId, entry.message.clientMessageId, deps);
      if (outcome === 'stop') return;
      if (outcome === 'next') continue;
      waiting.add(conversationId);
      playedElsewhere = true;
    }
  };

  const armRetry = (atMost: number): void => {
    if (playedElsewhere) later.arm(atMost);
    else later.calm();
    playedElsewhere = false;
  };

  const play = (read: () => Promise<Elsewhere>): Promise<void> => {
    if (replaying !== null && replaying.owner?.held() !== false) return replaying.done;
    const { owner, online } = params.deps();
    if (!online) return Promise.resolve();
    let leaseEndsIn = Number.POSITIVE_INFINITY;
    const started = {
      owner,
      done: read()
        .then((elsewhere) => {
          leaseEndsIn = elsewhere.leaseEndsIn;
          return replay(owner, elsewhere);
        })
        .finally(() => {
          if (replaying === started) replaying = null;
          armRetry(leaseEndsIn);
        }),
    };
    replaying = started;
    return started.done;
  };

  const nothingQueued = (): boolean => queuedSendsInOrder(outbox.getState()).length === 0;

  const flush = (): Promise<void> => (held === null && nothingQueued() ? Promise.resolve() : play(catchUp));

  const start = async (): Promise<void> => {
    if (threads !== undefined) following ??= followServedThreads(outbox, threads);
    const viewer = activeViewer();
    if (viewer !== null && viewer === holding()) return flush();
    /* Personne de connecté : la mémoire vient d'être vidée, la file rangée ne l'est pas. Garder `held` ferait
       écraser celle du compte par une file vide à son retour (#8682). */
    held = null;
    if (viewer === null) return;
    const reading = followOutbox(records, viewer, writtenOf);
    const stored = await reading.load().catch(() => undefined);
    if (activeViewer() !== viewer) return;
    if (holding() === viewer) return flush();
    /* Ce qu'un autre onglet envoie se montre ici, mais ne part pas d'ici : ses pièces seraient téléversées deux fois. */
    const elsewhere = await playedByOthers(stored);
    if (activeViewer() !== viewer) return;
    if (holding() === viewer) return flush();
    adopt(reading, stored);
    return nothingQueued() ? undefined : play(async () => elsewhere);
  };

  const forget = async (viewerId: string): Promise<void> => {
    if (holding() === viewerId) held = null;
    write(() => eraseStoredOutbox(records, viewerId));
    await writing;
  };

  return { start, flush, forget, settled: () => writing };
}
