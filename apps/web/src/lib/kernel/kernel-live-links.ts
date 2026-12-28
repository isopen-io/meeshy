import { createStore } from 'zustand/vanilla';

import type { SavableMedia } from '@/lib/media/save-piece';

import type { KernelLinkTarget } from './kernel-kept';

/** Ce que dit la carte d'un lien gardé (#26059), le même sur les trois plateformes : `kernel-kept-cards.vectors.json`. */
export type KernelLinkState = 'shown' | 'opensElsewhere' | 'deleted' | 'unavailable' | 'unreachable' | 'signedOut';

/** Servie mais échue, elle ne se montre plus : elle s'ouvre encore par la publication où je suis nommé, ou plus du tout. */
type Lapsed = 'opensElsewhere' | 'unavailable';

export type KernelLinkCard =
  | { readonly state: 'shown'; readonly title: string; readonly excerpt: string; readonly picture: SavableMedia | null; /** Quand elle cesse de se montrer, et ce qu'elle dira ; `null` : jamais. */ readonly ends: { readonly atMs: number; readonly then: Lapsed } | null }
  | { readonly state: Exclude<KernelLinkState, 'shown'> };

const lapsedOf = (referenceAccess: string | null | undefined): Lapsed => (referenceAccess === 'granted' ? 'opensElsewhere' : 'unavailable');

export type KernelServedFacts = { readonly expiresAt: string | Date | null | undefined; readonly isMine: boolean; readonly referenceAccess: string | null | undefined };

/** L'échéance d'une publication servie ; la mienne n'en a pas. */
export function endOf({ expiresAt, isMine, referenceAccess }: KernelServedFacts): { readonly atMs: number; readonly then: Lapsed } | null {
  const atMs = expiresAt == null || isMine ? Number.NaN : new Date(expiresAt).getTime();
  return Number.isNaN(atMs) ? null : { atMs, then: lapsedOf(referenceAccess) };
}

export function servedState(facts: KernelServedFacts, now: number): KernelLinkState {
  const end = endOf(facts);
  return end === null || now < end.atMs ? 'shown' : end.then;
}

/** Une panne n'est jamais lue comme une suppression : seul un 404 qui le dit en est une. */
export function refusedState({ status, code, reason }: { readonly status: number; readonly code?: string | undefined; readonly reason?: string | undefined }): KernelLinkState {
  if (status === 401) return 'signedOut';
  if (status === 403) return 'unavailable';
  if (status !== 404) return 'unreachable';
  if (reason === 'SESSION_NOT_RECOGNIZED') return 'signedOut';
  return code === 'POST_DELETED' ? 'deleted' : 'unavailable';
}

export const cardStateAt = (card: KernelLinkCard, now: number): KernelLinkState => (card.state === 'shown' && card.ends !== null && now >= card.ends.atMs ? card.ends.then : card.state);

/** `card` nul : première lecture en route. */
export type KernelLiveLink = { readonly card: KernelLinkCard | null; readonly picture: Blob | null };

export type KernelLiveLinksDeps = {
  readonly now: () => number;
  readonly card: (link: KernelLinkTarget, signal: AbortSignal) => Promise<KernelLinkCard>;
  readonly picture: (media: SavableMedia, signal: AbortSignal) => Promise<Blob | null>;
};

const REST_MS = 60_000;

export const liveKeyOf = ({ kind, id }: KernelLinkTarget): string => `${kind}:${id}`;

/** L'image se reconnaît à son adresse : celle d'une communauté change sans changer d'identifiant. */
const pictureUrlOf = (card: KernelLinkCard | null | undefined): string | null => (card?.state === 'shown' ? card.picture?.fileUrl ?? null : null);

/** Les liens gardés, relus en direct quand leur carte paraît. EN MÉMOIRE seulement : le Kernel se referme, tout s'oublie. */
export function createKernelLiveLinks({ now, card: readCard, picture: readPicture }: KernelLiveLinksDeps) {
  const store = createStore<Readonly<Record<string, KernelLiveLink>>>(() => ({}));
  const readAt = new Map<string, number>();
  const underWay = new Set<string>();
  let life = new AbortController();
  const put = (key: string, link: KernelLiveLink): void => store.setState((state) => ({ ...state, [key]: link }));

  const load = async (link: KernelLinkTarget): Promise<void> => {
    const key = liveKeyOf(link);
    if (underWay.has(key)) return;
    underWay.add(key);
    const { signal } = life;
    const before = store.getState()[key];
    if (before === undefined) put(key, { card: null, picture: null });
    const card = await readCard(link, signal).catch((): KernelLinkCard => ({ state: 'unreachable' }));
    if (signal.aborted) return;
    underWay.delete(key);
    // « Réessayer » a pu effacer la carte pendant la lecture : c'est celle de l'écran qui compte.
    if (card.state === 'unreachable') return store.getState()[key]?.card == null ? put(key, { card, picture: null }) : undefined;
    readAt.set(key, now());
    const isSamePicture = before?.picture != null && pictureUrlOf(before.card) === pictureUrlOf(card);
    put(key, { card, picture: isSamePicture ? before.picture : null });
    if (isSamePicture || card.state !== 'shown' || card.picture === null) return;
    const picture = await readPicture(card.picture, signal).catch(() => null);
    if (signal.aborted) return;
    if (picture === null) readAt.delete(key);
    else if (store.getState()[key]?.card === card) put(key, { card, picture });
  };

  return {
    store,
    /** La carte paraît à l'écran. */
    see: (link: KernelLinkTarget): void => {
      if (now() - (readAt.get(liveKeyOf(link)) ?? Number.NEGATIVE_INFINITY) >= REST_MS) void load(link);
    },
    retry: (link: KernelLinkTarget): void => {
      readAt.delete(liveKeyOf(link));
      put(liveKeyOf(link), { card: null, picture: null });
      void load(link);
    },
    leave: (): void => {
      life.abort();
      life = new AbortController();
      readAt.clear();
      underWay.clear();
      store.setState({}, true);
    },
  };
}

export type KernelLiveLinks = ReturnType<typeof createKernelLiveLinks>;
