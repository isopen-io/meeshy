/**
 * LE BRING QU'UN MESSAGE ENVOYÉ PAR L'APP PORTE (#26050) : `bringSent`, la bulle de départ de qui a fait sonner, ou
 * `bringReplyTo`, la réponse de qui l'a reçu. Dans une conversation chiffrée de bout en bout, c'est le seul chemin : le
 * serveur n'y apprend ni le message ni la réponse.
 *
 * - Le client NOMME un Bring, il ne pose rien : l'indicateur s'écrit ici, sans phrase, si l'auteur, la paire, la
 *   sonnerie et le délai concordent. Sinon le message part sans lui, et rien ne dit pourquoi.
 * - Un seul message par Bring et par sens, quel qu'en soit l'auteur : l'app, ou la passerelle (`bringPhrases.ts`).
 * - Un blocage ne se devine pas : la bulle d'un Bring accepté passe la porte du blocage comme le Bring l'a passée, et
 *   naît masquée à l'autre (`socketio/maskedReaders.ts`). Celle-là seulement : un second message est refusé.
 * - Qui a seulement coupé les Bring reçoit le message : il est écrit librement, il ne se perd pas. Rien n'a sonné, il
 *   se notifie donc comme un autre, et l'expéditeur ne voit aucune différence.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import { BRING_LINK_GRACE_MS, BRING_RING_WINDOW_MS, type BringSendLink } from '@meeshy/shared/types/bring';
import type { BringMessageMark } from '@meeshy/shared/utils/bring-message';
import { PARTICIPATION_VIVANTE } from '@meeshy/shared/utils/participation-vivante';
import { isBlockedBetween } from '../../utils/blocking';
import { enhancedLogger } from '../../utils/logger-enhanced';
import { getCacheStore, type CacheStore } from '../CacheStore';
import { pairOfMembers } from '../conversations/directPair';
import { thresholdsNow } from '../relations/relationRequestGate';
import { judge } from './bringLaw';
import { bringServiceEnabled } from './bringPush';

const logger = enhancedLogger.child({ module: 'BringSendLink' });

export type BringLinkCache = Pick<CacheStore, 'get' | 'set' | 'setnx' | 'del'>;

/** `unheard` : l'expéditeur était tenu dans le silence, personne n'a rien entendu. */
export type LinkableBring = { readonly bringId: string; readonly fromUserId: string; readonly toUserId: string; readonly unheard?: true };

export type BringSendDeps = {
  readonly prisma: Pick<PrismaClient, 'conversation' | 'user'>;
  readonly cache: BringLinkCache;
  /** La loi de la paire : `fromUserId` peut-il encore faire sonner `toUserId` ? */
  readonly allowed: (fromUserId: string, toUserId: string) => Promise<boolean>;
  readonly report: (message: string, error: unknown) => void;
};

/**
 * Ce que la passerelle a admis, jamais ce que le client a envoyé. `hiddenFrom` : la ligne naît masquée à cette personne.
 * `unannounced` : elle la reçoit, mais aucune sonnerie ne l'a prévenue.
 */
export type AdmittedBringLink = Pick<BringMessageMark, 'bringId' | 'direction'> & Pick<LinkableBring, 'fromUserId' | 'toUserId'> & { readonly hiddenFrom?: string; readonly unannounced?: true };

export type BringSendAdmission =
  | { readonly kind: 'none'; readonly link?: undefined; readonly release?: undefined }
  | { readonly kind: 'marked'; readonly link: AdmittedBringLink; readonly release: () => Promise<void> }
  /** Un blocage que le transport avait laissé passer pour une bulle de départ qui n'en est plus une. */
  | { readonly kind: 'blocked'; readonly link?: undefined; readonly release?: undefined };

type SendRequest = BringSendLink & { readonly clientMessageId?: string; readonly forwardedFromId?: string };
type Named = Pick<BringMessageMark, 'bringId' | 'direction'>;

const BRING_ID = /^[0-9a-f]{24}$/;
const LINK_TTL_SECONDS = Math.ceil((BRING_RING_WINDOW_MS + BRING_LINK_GRACE_MS) / 1000);
/** La place se souvient de son porteur bien après le délai : rejouée tard, une bulle déjà partie n'est pas refusée. */
const SAID_TTL_SECONDS = 7 * 24 * 60 * 60;
const NONE: BringSendAdmission = { kind: 'none' };

const linkableKey = (bringId: string): string => `bring:linkable:${bringId}`;
const saidKey = ({ bringId, direction }: Named): string => `bring:said:${bringId}:${direction}`;
const toldKey = (bringId: string): string => `bring:told:${bringId}`;

export const bringSendDepsOf = (prisma: PrismaClient): BringSendDeps => {
  const report = (message: string, error: unknown): void => logger.warn(message, { error });
  return {
    prisma,
    // À la demande : un envoi qui ne nomme aucun Bring ne touche pas au cache.
    get cache() { return getCacheStore(); },
    allowed: async (fromUserId, toUserId) =>
      (await judge({ prisma, thresholds: thresholdsNow(), now: () => new Date(), enabled: bringServiceEnabled(), report }, fromUserId, toUserId)).ok,
    report,
  };
};

/** Ce Bring vient de sonner, ou l'expéditeur doit le croire : ses messages peuvent le nommer jusqu'au bout du délai. */
export const rememberLinkable = (cache: Pick<BringLinkCache, 'set'>, bring: LinkableBring): Promise<void> =>
  cache.set(linkableKey(bring.bringId), JSON.stringify(bring), LINK_TTL_SECONDS);

/**
 * Prend la place unique d'un sens. Le même porteur la retrouve (`held`) : un envoi rejoué garde son indicateur, mais seul
 * qui l'a prise (`taken`) la rend. `null` : un autre message l'occupe.
 */
export async function claimBringSaid(cache: BringLinkCache, named: Named, holder: string, formerHolder: string = holder): Promise<'taken' | 'held' | null> {
  if (await cache.setnx(saidKey(named), holder, SAID_TTL_SECONDS)) return 'taken';
  const current = await cache.get(saidKey(named));
  return current === holder || current === formerHolder ? 'held' : null;
}

export const releaseBringSaid = (cache: BringLinkCache, named: Named): Promise<void> => cache.del(saidKey(named));

/** « Mina répond à ton Bring » ne s'annonce qu'une fois par Bring. */
export const tellBringReplyOnce = (cache: BringLinkCache, bringId: string): Promise<boolean> => cache.setnx(toldKey(bringId), '1', LINK_TTL_SECONDS);

type Sender = { readonly clientMessageId?: string; readonly conversationId: string; readonly userId: string };

/** Avant #26082, le porteur ne disait que son envoi : ni sa conversation, ni son auteur. */
const formerHolderOf = ({ clientMessageId }: Sender): string => `app:${clientMessageId}`;
const holderOf = (sender: Sender): string => `${formerHolderOf(sender)}:${sender.conversationId}:${sender.userId}`;

/** Un transfert porte ce qu'un autre a écrit : il ne nomme aucun Bring. Sans `clientMessageId`, rien ne distingue deux envois. */
function namedBy({ bringSent, bringReplyTo, forwardedFromId, clientMessageId }: SendRequest): Named | null {
  if (!clientMessageId || forwardedFromId || (bringSent !== undefined && bringReplyTo !== undefined)) return null;
  const bringId = bringSent ?? bringReplyTo;
  if (typeof bringId !== 'string' || !BRING_ID.test(bringId)) return null;
  return { bringId, direction: bringSent === undefined ? 'reply' : 'sent' };
}

async function linkableOf(cache: BringLinkCache, bringId: string): Promise<LinkableBring | null> {
  const raw = await cache.get(linkableKey(bringId));
  return raw === null ? null : (JSON.parse(raw) as LinkableBring);
}

async function membersOf(prisma: BringSendDeps['prisma'], conversationId: string): Promise<readonly { readonly id: string; readonly userId: string | null }[]> {
  const conversation = await prisma.conversation.findUnique({
    where: { id: conversationId },
    select: { type: true, participants: { where: { ...PARTICIPATION_VIVANTE }, select: { id: true, userId: true } } },
  });
  return conversation?.type === 'direct' ? conversation.participants : [];
}

type Placed = { readonly bring: LinkableBring; readonly authorUserId: string; readonly peerUserId: string };

/** Le Bring nommé est bien celui de l'auteur, et cette conversation le tête-à-tête des deux. */
async function placeOf(deps: BringSendDeps, named: Named, conversationId: string, isAuthor: (member: { readonly id: string; readonly userId: string | null }) => boolean): Promise<Placed | null> {
  const bring = await linkableOf(deps.cache, named.bringId);
  if (!bring) return null;
  const members = await membersOf(deps.prisma, conversationId);
  const authorUserId = members.find(isAuthor)?.userId ?? null;
  const [expected, peerUserId] = named.direction === 'sent' ? [bring.fromUserId, bring.toUserId] : [bring.toUserId, bring.fromUserId];
  const pair = pairOfMembers(members.map(({ userId }) => userId));
  if (!pair || authorUserId !== expected || ![pair.userId, pair.peerId].includes(peerUserId)) return null;
  return { bring, authorUserId, peerUserId };
}

const quietly = <T>(deps: BringSendDeps, message: string, fallback: T, run: () => Promise<T>): Promise<T> =>
  run().catch((error: unknown) => {
    deps.report(message, error);
    return fallback;
  });

/** Juste avant l'écriture du message. Un blocage illisible LÈVE : le message ne part pas, et l'app le renvoie. */
export async function admitBringSend(
  deps: BringSendDeps,
  { request, conversationId, participantId }: { readonly request: SendRequest; readonly conversationId: string; readonly participantId: string },
): Promise<BringSendAdmission> {
  const named = namedBy(request);
  if (!named) return NONE;
  const placed = await quietly(deps, 'Bring link unreadable', null, () => placeOf(deps, named, conversationId, ({ id }) => id === participantId));
  const claim = ({ authorUserId }: Placed) => {
    const sender = { clientMessageId: request.clientMessageId, conversationId, userId: authorUserId };
    return quietly(deps, 'Bring link not claimed', null, () => claimBringSaid(deps.cache, named, holderOf(sender), formerHolderOf(sender)));
  };
  const marked = ({ bring }: Placed, claimed: 'taken' | 'held', reach: Pick<AdmittedBringLink, 'hiddenFrom' | 'unannounced'> = {}): BringSendAdmission => ({
    kind: 'marked',
    link: { ...named, fromUserId: bring.fromUserId, toUserId: bring.toUserId, ...reach },
    release: async () => { if (claimed === 'taken') await quietly(deps, 'Bring link not released', undefined, () => releaseBringSaid(deps.cache, named)); },
  });

  if (named.direction === 'reply') {
    if (!placed || placed.bring.unheard) return NONE;
    const open = await quietly(deps, 'Bring law unreadable', false, () => deps.allowed(placed.bring.fromUserId, placed.bring.toUserId));
    const claimed = open ? await claim(placed) : null;
    return claimed ? marked(placed, claimed) : NONE;
  }
  const blocked = placed ? await isBlockedBetween(deps.prisma, placed.authorUserId, placed.peerUserId) : await blockedHere(deps, conversationId, participantId);
  const claimed = placed ? await claim(placed) : null;
  if (placed && claimed) return marked(placed, claimed, blocked ? { hiddenFrom: placed.peerUserId } : placed.bring.unheard ? { unannounced: true } : {});
  return blocked ? { kind: 'blocked' } : NONE;
}

async function blockedHere(deps: BringSendDeps, conversationId: string, participantId: string): Promise<boolean> {
  const members = await membersOf(deps.prisma, conversationId);
  const author = members.find(({ id }) => id === participantId)?.userId;
  if (!author) return false;
  const verdicts = await Promise.all(members.map(({ userId }) => (userId ? isBlockedBetween(deps.prisma, author, userId) : false)));
  return verdicts.includes(true);
}

/**
 * La porte du blocage des transports : cet envoi est-il la bulle de départ d'un Bring que l'auteur a fait sonner, et la
 * première ? Lecture seule ; {@link admitBringSend} tranche. Dans le doute, non : l'envoi est refusé, comme à l'ordinaire.
 */
export async function bringSentGoesThrough(deps: BringSendDeps, request: SendRequest & { readonly conversationId: string; readonly userId: string }): Promise<boolean> {
  const named = namedBy(request);
  if (named?.direction !== 'sent') return false;
  return quietly(deps, 'Bring link unreadable', false, async () => {
    const holder = await deps.cache.get(saidKey(named));
    if (holder === holderOf(request)) return true;
    if (holder !== null && holder !== formerHolderOf(request)) return false;
    return (await placeOf(deps, named, request.conversationId, ({ userId }) => userId === request.userId)) !== null;
  });
}
