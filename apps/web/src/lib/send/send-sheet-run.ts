import type { AccountHold } from '@/lib/api/account-hold';
import { forwardBodyOf, type ForwardResult, type ForwardSource } from '@/lib/api/forward';
import type { ApiResult } from '@/lib/api/http';
import { canSendPlaintext, E2EE_PLAINTEXT_WITHHELD } from '@/lib/end-to-end-regime-ledger';
import type { SendMessageBody, SentMessageAck } from '@/lib/api/messages';
import type { PublishedPost } from '@/lib/api/share-publish';

import { sendFractionOf } from './send-fraction';
import type { SendProgressState } from './send-progress';
import { createRunFiles, stepWithout } from './send-run-files';
import type { PublishFormat, SendPayload, SendPlanEntry, SendStep } from './send-sheet-plan';
import { failureOf, MUTATION_RESULT_GONE, refusalOf, StepFailed, TakenOver, WentOffline, type SendFailure } from './send-step-failure';

/**
 * LE MOTEUR D'EXÉCUTION D'UN ENVOI (#8884, #10948) — joue le plan de
 * `send-sheet-plan` cible par cible, à PORTS INJECTÉS : ce fichier n'importe
 * aucun réseau. `send-sheet-ports.ts` branche les vrais ; les témoins des
 * factices.
 *
 * **SÉQUENTIEL, dans l'ordre choisi** : la première cible qui réussit
 * téléverse, les suivantes copient côté serveur ; le seau d'écriture de la
 * passerelle est ménagé.
 *
 * **Le rejeu ne renvoie JAMAIS ce qui est parti.** Chaque cible mémorise
 * combien de ses étapes sont accomplies, et chaque étape fige son
 * `clientMessageId` : un envoi dont l'accusé s'est perdu se rejoue sous le MÊME
 * identifiant, que la passerelle dédoublonne.
 *
 * **Hors ligne, rien n'est refusé : la cible passe « En file »** (`queued`),
 * sans aucun appel. Tout ce que le rejeu exige vit dans un INSTANTANÉ
 * (`snapshot()`, `resume`) que la file durable (`send-queue.ts`) écrit dans
 * IndexedDB à chaque progrès : fermer la feuille, puis l'application, ne perd
 * rien, et le retour du réseau reprend où l'on s'était arrêté.
 */

export type { SendFailure } from './send-step-failure';

export type TargetStatus =
  | { readonly state: 'idle' }
  | { readonly state: 'queued' }
  | { readonly state: 'sending' }
  | { readonly state: 'sent'; readonly conversationId?: string }
  | { readonly state: 'failed'; readonly failure: SendFailure }
  /** Tous les fichiers ont été annulés (#26814) : rien n'est parti, et rien ne partira. */
  | { readonly state: 'cancelled' };

export type SendRunState = {
  readonly phase: 'idle' | 'running' | 'done';
  readonly order: readonly string[];
  readonly statuses: Readonly<Record<string, TargetStatus>>;
  /** Les fichiers annulés un par un, par leur rang dans l'envoi. */
  readonly withdrawn: readonly number[];
  /** Ceux qui sont arrivés, et qu'on ne peut donc plus annuler. */
  readonly arrived: readonly number[];
};

/** Un média téléversé comme `PostMedia` (TUS) — l'identité serveur d'un fichier publié. */
export type ReadyMedia = {
  readonly postMediaId: string;
  readonly fileUrl: string;
  readonly mimeType: string;
  readonly thumbHash?: string;
};

/** Ce qu'un message de fichiers a déjà coûté : ses pièces, et le premier message qui les porte (copié ensuite). */
type Upload = { readonly attachmentIds: readonly string[] | null; readonly firstMessageId: string | null };

/** TOUT ce qu'un rejeu exige, sérialisable (IndexedDB) — jamais une promesse, jamais une fonction. */
export type SendRunSnapshot = {
  readonly statuses: Readonly<Record<string, TargetStatus>>;
  readonly completed: Readonly<Record<string, number>>;
  readonly clientIds: Readonly<Record<string, string>>;
  readonly conversations: Readonly<Record<string, string>>;
  readonly uploads: Readonly<Record<string, Upload>>;
  readonly media: Readonly<Record<string, ReadyMedia>>;
  /** Absent d'un envoi écrit avant #26814, et de celui dont aucun fichier n'est annulé. */
  readonly withdrawn?: readonly number[];
};

/** La clé d'une création (`X-Client-Mutation-Id`) : la même à chaque reprise, la passerelle ne crée qu'une fois (#8682). */
type Keyed = { readonly mutationId?: string };

export type SendSheetPorts = {
  /** Le compte pour qui ces ports parlent (#8682) : parti, ils sont morts pour toujours. Absent : un témoin sans compte. */
  readonly owner?: Pick<AccountHold, 'signal' | 'held'>;
  readonly online: () => boolean;
  readonly openDirect: (userId: string) => Promise<ApiResult<{ readonly id: string }>>;
  readonly openGroup: (params: Keyed & { readonly userIds: readonly string[]; readonly title: string }) => Promise<ApiResult<{ readonly id: string }>>;
  readonly forward: (params: {
    readonly messages: readonly ForwardSource[];
    readonly sourceConversationId?: string;
    readonly targetConversationId: string;
    readonly nextClientMessageId: () => string;
    readonly ephemeralDuration?: number;
  }) => Promise<ForwardResult>;
  readonly sendMessage: (params: { readonly conversationId: string; readonly body: SendMessageBody }) => Promise<ApiResult<SentMessageAck>>;
  /** `signals`, au rang de chaque fichier : celui qui tombe quitte l'envoi, les autres partent ; rend les identifiants de ceux qui restent. */
  readonly uploadFiles: (files: readonly File[], signals?: readonly AbortSignal[]) => Promise<ApiResult<{ readonly attachmentIds: readonly string[] }>>;
  readonly fetchFile: (media: { readonly url: string; readonly mime: string; readonly name: string }) => Promise<File | null>;
  readonly uploadMedia: (file: File, signal?: AbortSignal) => Promise<ApiResult<ReadyMedia>>;
  readonly publishMedia: (params: Keyed & { readonly format: PublishFormat; readonly media: ReadyMedia; readonly caption?: string }) => Promise<ApiResult<PublishedPost>>;
  readonly publishFromAttachment: (params: Keyed & { readonly attachmentId: string; readonly target: PublishFormat; readonly content?: string }) => Promise<ApiResult<PublishedPost>>;
  readonly repost: (params: Keyed & { readonly postId: string; readonly targetType: PublishFormat; readonly content?: string; readonly isQuote: boolean }) => Promise<ApiResult<PublishedPost>>;
  readonly createTextPost: (params: Keyed & { readonly type: PublishFormat; readonly content: string }) => Promise<ApiResult<PublishedPost>>;
  readonly newClientMessageId: () => string;
};

export type SendRun = {
  readonly getState: () => SendRunState;
  readonly subscribe: (listener: () => void) => () => void;
  /** Joue toutes les cibles qui ne sont pas parties, dans l'ordre. Ne rejette JAMAIS. */
  readonly start: () => Promise<void>;
  /** Rejoue UNE cible échouée, à partir de sa première étape non accomplie. */
  readonly retry: (key: string) => Promise<void>;
  /** Rejoue les cibles échouées sur un motif rejouable ET celles en file. */
  readonly retryFailed: () => Promise<void>;
  /** Annule UN fichier ; `false` quand il est trop tard, ou qu'il n'y en a pas. */
  readonly withdraw: (index: number) => boolean;
  /** La part envoyée de tout l'envoi, de 0 à 1 ; `null` quand rien ne se mesure. */
  readonly sentPart: (pieces: SendProgressState['pieces']) => number | null;
  readonly snapshot: () => SendRunSnapshot;
};

/** Ce que la file durable tient d'un envoi, en plus de ce que la feuille en voit. */
export type SendEngine = SendRun & {
  /** Un autre onglet a fait avancer cet envoi : on repart de là où IL en est (#8682). */
  readonly restore: (snapshot: SendRunSnapshot) => void;
};

export const sentCountOf = (state: SendRunState): number =>
  Object.values(state.statuses).filter((status) => status.state === 'sent').length;

export const failedKeysOf = (state: SendRunState): readonly string[] =>
  state.order.filter((key) => state.statuses[key]?.state === 'failed');

export const queuedKeysOf = (state: SendRunState): readonly string[] =>
  state.order.filter((key) => state.statuses[key]?.state === 'queued');

/** Tous ses fichiers ont été annulés : l'envoi n'est ni parti ni échoué. */
export const isCancelled = (state: SendRunState): boolean => state.order.some((key) => state.statuses[key]?.state === 'cancelled');

/** La cible n'est pas finie : ni envoyée, ni refusée pour de bon. */
export const pendingKeysOf = (state: SendRunState): readonly string[] =>
  state.order.filter((key) => {
    const status = state.statuses[key];
    return status === undefined || status.state === 'idle' || status.state === 'queued' || status.state === 'sending' || (status.state === 'failed' && status.failure.kind !== 'refused');
  });

const contentProp = (content: string | undefined): { readonly content?: string } => (content === undefined ? {} : { content });

/** Ce qui était en vol au moment de l'instantané n'a pas fini : il redevient en file. */
const settledStatus = (status: TargetStatus): TargetStatus => (status.state === 'sending' || status.state === 'idle' ? { state: 'queued' } : status);

export function createSendRun(params: {
  readonly entries: readonly SendPlanEntry[];
  readonly payload: SendPayload;
  /** La langue d'ORIGINE des messages que le moteur compose (légende, lien). */
  readonly language: string;
  readonly ports: SendSheetPorts;
  /** L'instantané d'un envoi interrompu (file durable). */
  readonly resume?: SendRunSnapshot;
  /** Prévenu à chaque progrès — la file durable y écrit son instantané. */
  readonly onProgress?: (snapshot: SendRunSnapshot) => void;
  /** `false` : un autre onglet a repris cet envoi, rien de plus ne part d'ici (#8682). */
  readonly ours?: () => Promise<boolean>;
}): SendEngine {
  const { entries, payload, language, ports } = params;
  const order = entries.map((entry) => entry.key);
  const listeners = new Set<() => void>();
  const completed = new Map<string, number>();
  const clientIds = new Map<string, string>();
  const conversations = new Map<string, string>(entries.flatMap((entry) => (entry.target.kind === 'conversation' ? [[entry.key, entry.target.conversationId] as const] : [])));
  const ours = params.ours ?? (async () => true);

  const need = async <T,>(result: Promise<ApiResult<T>>): Promise<T> => {
    const settled = await result;
    if (!settled.ok) {
      const failure = failureOf(settled);
      if (failure.kind === 'network' && !ports.online()) throw new WentOffline();
      throw new StepFailed(failure);
    }
    return settled.data;
  };
  const files = createRunFiles({ payload, ports, resume: params.resume, need, onArrived: () => announce({ ...state, arrived: files.arrived() }) });

  const learn = (from: SendRunSnapshot): void => {
    Object.entries(from.completed).forEach(([key, done]) => completed.set(key, done));
    Object.entries(from.clientIds).forEach(([slot, id]) => clientIds.set(slot, id));
    Object.entries(from.conversations).forEach(([key, id]) => conversations.set(key, id));
  };
  if (params.resume !== undefined) learn(params.resume);

  const cancelledAll = (): SendRunState['statuses'] => Object.fromEntries(order.map((key) => [key, { state: 'cancelled' } as const]));
  /** Deux onglets ont pu annuler chacun leur fichier : à eux deux, il ne reste rien à envoyer (#8682). */
  const statusesOf = (from: SendRunSnapshot | undefined): SendRunState['statuses'] =>
    files.isEmptied()
      ? cancelledAll()
      : Object.fromEntries(order.map((key): [string, TargetStatus] => [key, from?.statuses[key] === undefined ? { state: 'idle' } : settledStatus(from.statuses[key])]));

  let state: SendRunState = { phase: 'idle', order, statuses: statusesOf(params.resume), withdrawn: files.withdrawn(), arrived: files.arrived() };

  const snapshot = (): SendRunSnapshot => ({
    statuses: state.statuses,
    completed: Object.fromEntries(completed),
    clientIds: Object.fromEntries(clientIds),
    conversations: Object.fromEntries(conversations),
    ...files.snapshot(),
  });

  const announce = (next: SendRunState): void => {
    state = next;
    listeners.forEach((listener) => listener());
  };
  const publishState = (next: SendRunState): void => {
    announce(next);
    params.onProgress?.(snapshot());
  };
  const setStatus = (key: string, status: TargetStatus): void => publishState({ ...state, statuses: { ...state.statuses, [key]: status } });

  /** Un progrès qui ne change aucun statut s'écrit AUSSI : interrompu ici, l'envoi repris ne refait ni l'étape finie, ni l'identifiant parti. */
  const noteProgress = (): void => params.onProgress?.(snapshot());

  const clientIdFor = (slot: string): string => {
    const known = clientIds.get(slot);
    if (known !== undefined) return known;
    const fresh = ports.newClientMessageId();
    clientIds.set(slot, fresh);
    noteProgress();
    return fresh;
  };

  /** La même clé, sous le préfixe que la passerelle valide pour une création. */
  const mutationIdFor = (slot: string): string => clientIdFor(slot).replace(/^cid_/, 'cmid_');

  const publish = async (result: Promise<ApiResult<PublishedPost>>): Promise<void> => {
    const settled = await result;
    if (!settled.ok && settled.code === MUTATION_RESULT_GONE) return;
    await need(Promise.resolve(settled));
  };

  /* #12949 — toute étape vers une conversation (texte, fichiers, transfert)
     la résout ici, AVANT de téléverser ou d'envoyer : une conversation vue
     chiffrée de bout en bout ne reçoit rien en clair. */
  const conversationOf = (key: string): string => {
    const id = conversations.get(key);
    if (id === undefined) throw new StepFailed({ kind: 'refused', status: 0, message: 'Conversation introuvable' });
    if (!canSendPlaintext({ conversationId: id })) {
      throw new StepFailed({ kind: 'refused', status: 0, message: 'Conversation chiffrée de bout en bout', code: E2EE_PLAINTEXT_WITHHELD });
    }
    return id;
  };

  const send = async (key: string, slot: string, body: Omit<SendMessageBody, 'originalLanguage' | 'clientMessageId'>): Promise<SentMessageAck> =>
    need(ports.sendMessage({ conversationId: conversationOf(key), body: { ...body, originalLanguage: language, clientMessageId: clientIdFor(slot) } }));

  async function playStep(key: string, index: number, step: SendStep): Promise<void> {
    const slot = `${key}#${index}`;
    switch (step.kind) {
      case 'open-direct': {
        const opened = await need(ports.openDirect(step.userId));
        conversations.set(key, opened.id);
        return;
      }
      case 'open-group': {
        const opened = await need(ports.openGroup({ mutationId: mutationIdFor(slot), userIds: step.userIds, title: step.title }));
        conversations.set(key, opened.id);
        return;
      }
      case 'forward': {
        let n = 0;
        const result = await ports.forward({
          messages: step.messages,
          sourceConversationId: step.sourceConversationId,
          targetConversationId: conversationOf(key),
          nextClientMessageId: () => clientIdFor(`${slot}/${(n += 1)}`),
          ...(step.ephemeralDuration === undefined ? {} : { ephemeralDuration: step.ephemeralDuration }),
        });
        if (result.ok) return;
        const transport = result.status === 0;
        if (transport && !ports.online()) throw new WentOffline();
        throw new StepFailed(transport ? { kind: 'network' } : refusalOf(result.status ?? 0, result.error, result.code));
      }
      case 'forward-attachment': {
        const body = forwardBodyOf({
          message: { id: step.messageId, content: '', originalLanguage: language },
          sourceConversationId: step.sourceConversationId,
          clientMessageId: clientIdFor(slot),
          forwardedAttachmentIds: [step.attachmentId],
        });
        await need(ports.sendMessage({ conversationId: conversationOf(key), body }));
        return;
      }
      case 'text':
        await send(key, slot, { content: step.text });
        return;
      case 'send-files':
        conversationOf(key);
        return files.send(step, (body) => send(key, slot, body));
      case 'publish-attachment':
        await publish(ports.publishFromAttachment({ mutationId: mutationIdFor(slot), attachmentId: step.attachmentId, target: step.format, ...contentProp(step.content) }));
        return;
      case 'repost':
        await publish(ports.repost({ mutationId: mutationIdFor(slot), postId: step.postId, targetType: step.format, ...contentProp(step.content), isQuote: step.isQuote }));
        return;
      case 'publish-file':
        return files.publish(step, (media) =>
          publish(ports.publishMedia({ mutationId: mutationIdFor(slot), format: step.format, media, ...(step.caption === undefined ? {} : { caption: step.caption }) })),
        );
      case 'publish-text':
        await publish(ports.createTextPost({ mutationId: mutationIdFor(slot), type: step.format, content: step.content }));
        return;
    }
  }

  async function playTarget(entry: SendPlanEntry): Promise<void> {
    const { key, steps } = entry;
    if (files.isEmptied()) return;
    if (!ports.online()) {
      setStatus(key, { state: 'queued' });
      return;
    }
    setStatus(key, { state: 'sending' });
    try {
      for (let index = completed.get(key) ?? 0; index < steps.length; index += 1) {
        if (!ports.online()) throw new WentOffline();
        if (!(await ours())) throw new TakenOver();
        const step = stepWithout(steps, index, files.isGone);
        if (step !== null) await playStep(key, index, step);
        if (files.isEmptied()) return;
        if (!(await ours())) throw new TakenOver();
        completed.set(key, index + 1);
        noteProgress();
      }
      const conversationId = conversations.get(key);
      setStatus(key, { state: 'sent', ...(conversationId === undefined ? {} : { conversationId }) });
    } catch (error) {
      if (files.isEmptied()) return;
      if (error instanceof WentOffline || !(await ours())) {
        setStatus(key, { state: 'queued' });
        return;
      }
      setStatus(key, { state: 'failed', failure: error instanceof StepFailed ? error.failure : { kind: 'network' } });
    }
  }

  let queue: Promise<void> = Promise.resolve();
  const enqueue = (work: () => Promise<void>): Promise<void> => {
    const next = queue.then(work, work);
    queue = next.then(
      () => undefined,
      () => undefined,
    );
    return next;
  };

  const playAll = async (picked: readonly SendPlanEntry[]): Promise<void> => {
    if (picked.length === 0) return;
    publishState({ ...state, phase: 'running' });
    for (const entry of picked) await playTarget(entry);
    publishState({ ...state, phase: 'done' });
  };

  const isReplayable = (key: string): boolean => {
    const status = state.statuses[key];
    return status?.state === 'queued' || (status?.state === 'failed' && status.failure.kind !== 'refused');
  };

  return {
    getState: () => state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    start: () => enqueue(() => playAll(entries.filter((entry) => state.statuses[entry.key]?.state !== 'sent' && state.statuses[entry.key]?.state !== 'failed'))),
    retry: (key) =>
      enqueue(async () => {
        const entry = entries.find((candidate) => candidate.key === key);
        const status = state.statuses[key];
        if (entry === undefined || (status?.state !== 'failed' && status?.state !== 'queued')) return;
        await playAll([entry]);
      }),
    withdraw: (index) => {
      if (pendingKeysOf(state).length === 0 || !files.withdraw(index)) return false;
      publishState({
        ...state,
        withdrawn: files.withdrawn(),
        ...(files.isEmptied() ? { statuses: cancelledAll() } : {}),
      });
      return true;
    },
    sentPart: (pieces) => sendFractionOf({ entries, payload, ...files.snapshot() }, pieces),
    retryFailed: () => enqueue(() => playAll(entries.filter((entry) => isReplayable(entry.key)))),
    snapshot,
    restore: (from) => {
      learn(from);
      files.learn(from);
      announce({ ...state, statuses: statusesOf(from), withdrawn: files.withdrawn(), arrived: files.arrived() });
    },
  };
}
