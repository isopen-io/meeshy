import { createStore, type StoreApi } from 'zustand/vanilla';

import { pillTypingArmed } from '@/lib/view/pill-armed';

/**
 * LE MAGASIN DE FRAPPE — CÔTÉ RÉCEPTION (#5793). Miroir
 * `ConversationListViewModel.swift:966-990`/`:1490-1514` : un frappeur
 * entré par `typing:start` disparaît sur `typing:stop`, OU — à défaut, un
 * `stop` qui se perd (déconnexion brutale du pair) — après
 * `TYPING_SAFETY_TIMEOUT_MS` sans nouveau `start` (le minuteur de 15 s
 * iOS, `:1490-1492`). La rangée survit tant qu'il reste au moins un
 * frappeur (`:1500-1514`) : `stop` retire SEULEMENT celui nommé.
 *
 * `zustand/vanilla`, motif `outbox-store.ts` : ce fichier ne sait rien de la
 * vue — `use-typists.ts` s'y abonne via `zustand/react`. Le minuteur de
 * SÉCURITÉ (le `setTimeout` qui appelle `stop` après 15 s) vit dans
 * `api/socket.ts`, qui possède déjà l'horloge de la connexion (motif
 * `outbox-store.ts` / `perform-send.ts` : la RÈGLE d'expiration est ici, son
 * DÉCLENCHEUR est chez l'appelant qui a une horloge à offrir) — ce magasin
 * reste un réducteur PUR, injectable en `now`.
 */
export const TYPING_SAFETY_TIMEOUT_MS = 15_000;

export type TypingEntry = {
  readonly userId: string;
  readonly displayName: string;
  /** Epoch ms — passé cette date, l'entrée est PÉRIMÉE (`typistsOf`) même si
   * personne n'a appelé `stop` (miroir iOS `:1490-1492`). */
  readonly expiresAt: number;
};

export type TypingState = {
  readonly byConversation: Readonly<Record<string, readonly TypingEntry[]>>;
  /** `typing:start` — REMPLACE l'entrée du même frappeur EN PLACE (repousse
   * son échéance sans déplacer sa position), ne la double jamais. Miroir
   * `ConversationSocketHandler.swift:366-380` (`typingUserOrder`) : l'ORDRE
   * est celui de la PREMIÈRE apparition, jamais celui du dernier keepalive
   * (revue-correction #6171, défaut 3). */
  start(conversationId: string, entry: { readonly userId: string; readonly displayName: string }, now: number): void;
  /** `typing:stop` — retire SEULEMENT ce frappeur ; la ligne survit tant
   * qu'il en reste un autre. */
  stop(conversationId: string, userId: string): void;
};

export type TypingStoreApi = StoreApi<TypingState>;

export function createTypingStore(): TypingStoreApi {
  return createStore<TypingState>((set) => ({
    byConversation: {},
    start: (conversationId, entry, now) =>
      set((state) => {
        const current = state.byConversation[conversationId] ?? [];
        const next = { ...entry, expiresAt: now + TYPING_SAFETY_TIMEOUT_MS };
        /**
         * EN PLACE, jamais retiré-puis-ajouté (revue-correction #6171,
         * défaut 3) — un `typing:start` de KEEPALIVE (le même frappeur
         * réarme son échéance toutes les ~3 s tant qu'il écrit) ne doit ni
         * déplacer son rang dans le roster ni changer le MENEUR
         * (`typingLead`/`typing-roster.ts`, le premier apparu). L'ancienne
         * forme (`filter` puis `[...reste, next]`) reléguait le frappeur en
         * queue à chaque keepalive : le meneur et l'ordre à deux noms
         * s'inversaient toutes les ~3 s (falsifié par
         * `roster-order.falsification.test.ts`, repris ci-dessous).
         */
        const alreadyAt = current.findIndex((e) => e.userId === entry.userId);
        const entries = alreadyAt === -1 ? [...current, next] : current.map((e, i) => (i === alreadyAt ? next : e));
        return {
          byConversation: {
            ...state.byConversation,
            [conversationId]: entries,
          },
        };
      }),
    stop: (conversationId, userId) =>
      set((state) => {
        const current = state.byConversation[conversationId];
        if (current === undefined) return state;
        const next = current.filter((e) => e.userId !== userId);
        if (next.length === current.length) return state;
        if (next.length === 0) {
          const { [conversationId]: _removed, ...rest } = state.byConversation;
          return { byConversation: rest };
        }
        return { byConversation: { ...state.byConversation, [conversationId]: next } };
      }),
  }));
}

/** L'INSTANCE UNIQUE — motif `outboxStore`/`conversationStore` (un magasin
 * par application, partagé par la connexion et par tout écran monté). */
export const typingStore: TypingStoreApi = createTypingStore();

/* Tient le portillon de la pastille, qui vit dans l'entrée et n'importe pas ce magasin. */
typingStore.subscribe((state) => pillTypingArmed.setState(Object.keys(state.byConversation).length > 0, true));

const EMPTY: readonly TypingEntry[] = [];

/** Le sélecteur PUR — filtre les entrées PÉRIMÉES sans muter le magasin (le
 * ménage réel se fait par le minuteur de sécurité de l'appelant, jamais ici
 * : un sélecteur qui écrit romprait la règle « lire ne modifie jamais »). */
export function typistsOf(state: TypingState, conversationId: string, now: number): readonly TypingEntry[] {
  const entries = state.byConversation[conversationId];
  if (entries === undefined) return EMPTY;
  const alive = entries.filter((e) => e.expiresAt > now);
  return alive.length === entries.length ? entries : alive;
}

/**
 * LE NOM À AFFICHER SUR CHAQUE LIGNE DE LISTE (#5793, ligne 2 de la Lentille)
 * — `conversationId → noms des frappeurs vivants qui ne sont pas le lecteur`,
 * dans l'ordre d'arrivée : le composeur partagé en tire « X écrit… », « X et Y
 * écrivent… » ou « N personnes écrivent… » (#7547).
 *
 * Rendu par CONVERSATION plutôt que par entrée : une rangée ne peut pas
 * appeler de hook (elle est rendue dans un `.map`), donc c'est l'ÉCRAN qui
 * s'abonne une fois et distribue — motif `effectiveFlagsOf`/`effectiveUnreadOf`
 * (`conversation-store.ts`), déjà la forme que `routes/conversations.tsx`
 * emploie pour les overrides.
 *
 * Fonction PURE, `now` injecté : c'est elle qui porte le témoin, pas le hook.
 */
export function typistNamesOf(
  state: Pick<TypingState, 'byConversation'>,
  viewerId: string,
  now: number,
): Readonly<Record<string, readonly string[]>> {
  const names: Record<string, readonly string[]> = {};
  for (const [conversationId, entries] of Object.entries(state.byConversation)) {
    const alive = entries.filter((e) => e.userId !== viewerId && e.expiresAt > now).map((e) => e.displayName);
    if (alive.length > 0) names[conversationId] = alive;
  }
  return names;
}
