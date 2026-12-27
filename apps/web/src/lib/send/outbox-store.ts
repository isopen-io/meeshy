import { createStore, type StoreApi } from 'zustand/vanilla';

import type { ApiFailure } from '@/lib/api/http';
import type { LocalDelivery } from '@/lib/view/message';
import { pillSendingArmed } from '@/lib/view/pill-armed';

import type { PendingAttachment } from './attachments';
import type { LocalMessage } from './local-message';

/**
 * L'OUTBOX (#5813, étape 4) — le magasin qui porte un envoi tant que le
 * transport n'a pas tranché, HORS du cache TanStack (D-16 amendée par D-28,
 * § 0 de la spécification #5813). Même motif que `conversation-store.ts`
 * (`zustand/vanilla`, en mémoire — jamais `localStorage`, Q6 de la
 * spécification) : ce fichier ne sait rien de la vue, `use-send.ts` s'y
 * abonne via `zustand/react`. Sa copie sur l'appareil (IndexedDB) et son
 * rejeu au retour du réseau vivent à côté (`outbox-durability.ts`, #14698).
 *
 * `entries` est indexé PAR CONVERSATION : le magasin ne dépend d'aucun
 * composant monté, une entrée survit à un aller-retour vers `/` (§ 6.2 de la
 * spécification, « quitter le fil puis revenir »).
 */
export type OutboxEntry = {
  /** Le local — `id === clientMessageId` avant confirmation. */
  readonly message: LocalMessage;
  readonly delivery: LocalDelivery;
  readonly attempts: number;
  /** Epoch ms de la tentative COURANTE — l'horloge des 200 ms (§5 étape 9). */
  readonly startedAt: number;
  readonly lastError?: ApiFailure;
  /**
   * LA PHASE D'UPLOAD DE CETTE ENTRÉE (#5668) — absente pour un envoi sans
   * pièce jointe. `files` est la SÉLECTION D'ORIGINE (jamais rejouée deux
   * fois : `attachmentIds`, une fois posé, la remplace pour toute reprise
   * suivante — « aucune régénération au renvoi », même règle que le texte,
   * spécification #5668 § 0 « Reprise »). `attachmentIds` reste `undefined`
   * tant que `POST /attachments/upload` n'a pas RÉUSSI pour cette tentative.
   */
  readonly upload?: {
    readonly files: readonly PendingAttachment[];
    readonly attachmentIds?: readonly string[];
  };
  /* LE LIEU N'EST PLUS ICI (#7328) — il vit sur `message.location`, là où la
     bulle le rend et d'où `bodyOf` l'envoie. Posé sur l'entrée À CÔTÉ du
     message (#7280), il partait bien et restait invisible à son expéditeur :
     la bulle optimiste est rendue depuis `message`, pas depuis l'entrée. */
};

/**
 * UN ENVOI POSÉ HORS LIGNE EST EN FILE, PAS EN ÉCHEC (#25131) — `performSend`
 * l'enregistre `failed`, jamais tenté (`attempts: 0`), sans erreur : c'est le
 * marqueur que la file durable rejoue seule au retour du réseau
 * (`outbox-durability.ts`, `neverReachedServer`). L'interface le lit « en
 * attente » (sablier) ; le magasin, lui, garde `failed`, parce que `retrySend`
 * et le rejeu en dépendent. Dès la première tentative (`attempts ≥ 1`) ou la
 * première erreur, c'est un vrai échec, et il se dit comme tel.
 */
export const isQueuedOffline = (entry: Pick<OutboxEntry, 'delivery' | 'attempts' | 'lastError'>): boolean =>
  entry.delivery === 'failed' && entry.attempts === 0 && entry.lastError === undefined;

/** Ce que l'interface lit de l'entrée : « en file » compte pour « en attente ». */
export const shownDeliveryOf = (entry: Pick<OutboxEntry, 'delivery' | 'attempts' | 'lastError'>): LocalDelivery =>
  isQueuedOffline(entry) ? 'pending' : entry.delivery;

export type OutboxState = {
  readonly entries: Readonly<Record<string, readonly OutboxEntry[]>>;
  /**
   * COMBIEN D'ENVOIS SE SONT CONFIRMÉS, PAR CONVERSATION — des compteurs
   * MONOTONES, jamais un état d'entrée : une entrée confirmée n'existe plus.
   * C'est le seul signal qu'une confirmation a EU LIEU, et c'est ce que
   * l'annonce lecteur d'écran (`use-send.ts`) attendait. Le dériver du
   * compte d'entrées `failed` faisait dire « Message envoyé » au DÉBUT d'une
   * reprise (`markPending`, avant tout appel) et jamais sur un envoi réussi
   * du premier coup — l'annonce mentait dans les deux sens.
   *
   * INDEXÉ PAR CONVERSATION comme `entries`, et pour la même raison : un
   * compteur global ferait annoncer, dans le fil ouvert, la confirmation
   * d'un envoi parti d'une AUTRE surface. Aujourd'hui un seul fil est monté
   * à la fois ; ce hook est celui que les surfaces à venir copieront.
   */
  readonly confirmed: Readonly<Record<string, number>>;
  enqueue(conversationId: string, entry: OutboxEntry): void;
  markPending(conversationId: string, clientMessageId: string, startedAt: number): void;
  markFailed(conversationId: string, clientMessageId: string, failure?: ApiFailure): void;
  /**
   * L'UPLOAD DE CETTE ENTRÉE A RÉUSSI (#5668) — pose `upload.attachmentIds`,
   * pour qu'une reprise ultérieure (`retrySend`) saute la re-upload et
   * n'appelle QUE `POST …/messages`. N'existe que si `enqueue` a posé
   * `upload` (un envoi sans pièce jointe n'appelle jamais ce geste).
   */
  markUploaded(conversationId: string, clientMessageId: string, attachmentIds: readonly string[]): void;
  /**
   * LES IDS MÉMORISÉS NE DÉSIGNENT PLUS RIEN (#19865) — la passerelle a refusé
   * l'envoi par `ATTACHMENT_NOT_FOUND` : la ligne et les octets ont été
   * balayés faute d'avoir rejoint un message en 24 h. Le geste INVERSE de
   * `markUploaded`, et le seul moyen de sortir de l'impasse que la règle
   * « aucune régénération au renvoi » installe sinon : tant que
   * `upload.attachmentIds` est posé, toute reprise redemande la pièce
   * supprimée, et l'entrée ne peut plus JAMAIS aboutir alors que
   * `upload.files` porte encore le fichier (IndexedDB garde les `File`).
   *
   * Il efface le LOT ENTIER, jamais le seul id nommé par le refus : le refus
   * porte sur l'ENVOI, pas sur une pièce (`admitMessageAttachments` s'arrête au
   * premier fautif et ne nomme que lui), et la reprise repart donc du lot
   * entier. Les copies que le premier téléversement avait réussies deviennent
   * orphelines et partent au balayage suivant.
   *
   * **Ce n'est PAS parce que « rien n'a été attaché »** — l'admission admet
   * explicitement une pièce déjà portée par le message de ce même
   * `clientMessageId` (`carriersOfThisSend`), donc une pièce du lot peut avoir
   * un porteur. C'est pour ça que la décision est ici, et son coût réel aussi :
   * la pièce attachée ne se ré-attachera pas à la reprise (#19917).
   */
  forgetUploadedIds(conversationId: string, clientMessageId: string): void;
  /** LE GESTE DE LA CONFIRMATION — appelé par `perform-send.ts` sur un 2xx,
   * et de nulle part ailleurs : il incrémente `confirmed`. */
  remove(conversationId: string, clientMessageId: string): void;
  /**
   * L'ABANDON D'UNE ENTRÉE (#7729) — la retirer SANS la compter confirmée.
   * Le salut de l'accueil réécrit après un échec (`onboarding/greeting-send.ts`)
   * retire son ancien texte avant d'envoyer le nouveau : sans ce geste, la
   * bulle en échec resterait dans le fil avec son « Réessayer », et la rejouer
   * publierait le salut deux fois.
   */
  discard(conversationId: string, clientMessageId: string): void;
};

const withoutEntry = (
  entries: OutboxState['entries'],
  conversationId: string,
  clientMessageId: string,
): OutboxState['entries'] | null => {
  const current = entries[conversationId];
  if (current === undefined) return null;
  const next = current.filter((entry) => entry.message.clientMessageId !== clientMessageId);
  if (next.length === current.length) return null;
  if (next.length > 0) return { ...entries, [conversationId]: next };
  const { [conversationId]: _removed, ...rest } = entries;
  return rest;
};

const replaceEntry = (
  entries: readonly OutboxEntry[],
  clientMessageId: string,
  update: (entry: OutboxEntry) => OutboxEntry,
): readonly OutboxEntry[] =>
  entries.map((entry) => (entry.message.clientMessageId === clientMessageId ? update(entry) : entry));

export function createOutboxStore(): StoreApi<OutboxState> {
  return createStore<OutboxState>((set) => ({
    entries: {},
    confirmed: {},
    enqueue: (conversationId, entry) =>
      set((state) => ({
        entries: { ...state.entries, [conversationId]: [...(state.entries[conversationId] ?? []), entry] },
      })),
    /**
     * `attempts` compte l'ordinal de la tentative EN COURS ou À VENIR — posé
     * à l'`enqueue` (le PREMIER envoi, `perform-send.ts`) et INCRÉMENTÉ par
     * `markFailed` (« la prochaine tentative sera la N+1-ième »), jamais par
     * `markPending` : reprendre une entrée `'failed'` relance exactement la
     * tentative que `markFailed` vient de compter, sans en ouvrir une de
     * plus. Témoin 4.5 (6) : après un échec puis une reprise, `attempts`
     * vaut 2 PENDANT le second envol — un seul incrément entre les deux.
     */
    markPending: (conversationId, clientMessageId, startedAt) =>
      set((state) => {
        const current = state.entries[conversationId];
        if (current === undefined) return state;
        return {
          entries: {
            ...state.entries,
            [conversationId]: replaceEntry(current, clientMessageId, (entry) => ({
              ...entry,
              delivery: 'pending',
              startedAt,
            })),
          },
        };
      }),
    markFailed: (conversationId, clientMessageId, failure) =>
      set((state) => {
        const current = state.entries[conversationId];
        if (current === undefined) return state;
        return {
          entries: {
            ...state.entries,
            [conversationId]: replaceEntry(current, clientMessageId, (entry) => ({
              ...entry,
              delivery: 'failed',
              attempts: entry.attempts + 1,
              ...(failure === undefined ? {} : { lastError: failure }),
            })),
          },
        };
      }),
    markUploaded: (conversationId, clientMessageId, attachmentIds) =>
      set((state) => {
        const current = state.entries[conversationId];
        if (current === undefined) return state;
        return {
          entries: {
            ...state.entries,
            [conversationId]: replaceEntry(current, clientMessageId, (entry) =>
              entry.upload === undefined ? entry : { ...entry, upload: { ...entry.upload, attachmentIds } },
            ),
          },
        };
      }),
    forgetUploadedIds: (conversationId, clientMessageId) =>
      set((state) => {
        const current = state.entries[conversationId];
        if (current === undefined) return state;
        return {
          entries: {
            ...state.entries,
            [conversationId]: replaceEntry(current, clientMessageId, (entry) => {
              if (entry.upload === undefined || entry.upload.attachmentIds === undefined) return entry;
              /* La clé est RETIRÉE, jamais posée à `undefined` — pour le TYPE,
                 et pas pour la forme persistée : `exactOptionalPropertyTypes`
                 refuse `attachmentIds: undefined` sur un champ optionnel, et
                 c'est ce refus-là qui garde le geste. `uploadPhase` interroge
                 `!== undefined` et se comporterait pareil dans les deux cas,
                 comme `structuredClone`, qui garde une clé `undefined`. */
              const { attachmentIds: _forgotten, ...upload } = entry.upload;
              return { ...entry, upload };
            }),
          },
        };
      }),
    remove: (conversationId, clientMessageId) =>
      set((state) => {
        const entries = withoutEntry(state.entries, conversationId, clientMessageId);
        // Rien retiré ⇒ rien confirmé : le compteur ne bouge pas, et l'état
        // reste `toBe`-identique.
        if (entries === null) return state;
        const confirmed = {
          ...state.confirmed,
          [conversationId]: (state.confirmed[conversationId] ?? 0) + 1,
        };
        return { entries, confirmed };
      }),
    discard: (conversationId, clientMessageId) =>
      set((state) => {
        const entries = withoutEntry(state.entries, conversationId, clientMessageId);
        return entries === null ? state : { entries };
      }),
  }));
}

/** L'INSTANCE UNIQUE — l'application entière la partage (motif
 * `conversationStore`, `lib/conversation-store.ts:74`). */
export const outboxStore = createOutboxStore();

/* La pastille de la coquille n'importe pas ce magasin : il lui dit lui-même qu'il a de quoi (`pill-armed.ts`). */
outboxStore.subscribe((state) => pillSendingArmed.setState(Object.keys(state.entries).length > 0, true));

export const EMPTY_ENTRIES: readonly OutboxEntry[] = [];

export const entriesOf = (state: OutboxState, conversationId: string): readonly OutboxEntry[] =>
  state.entries[conversationId] ?? EMPTY_ENTRIES;

export const confirmedCountOf = (state: OutboxState, conversationId: string): number =>
  state.confirmed[conversationId] ?? 0;
