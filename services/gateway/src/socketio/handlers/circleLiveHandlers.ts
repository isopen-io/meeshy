/**
 * Les portes socket du DIRECT entre Proches et Sangs (jalon 2 des cercles, #13925) : le
 * talkie (#13935), l'écoute partagée (#13934), le partage temporaire de position (#16980) et la séance « ensemble »
 * (#17012), la batterie (#14147), « Tu es où ? » (#23174) et les balayages (téléphone injoignable #18737, inactivité, SOS, alertes de santé à renvoyer). Un seul site d'enregistrement, pour que
 * le gestionnaire de sockets n'en grossisse pas d'une ligne par feature.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIOWithRooms } from '../serverEmit';
import { ensureAlertResendSweep } from './AlertResendHandler';
import { batteryHandlerDeps, listenBattery } from './BatteryHandler';
import { listenNowPlaying, nowPlayingHandlerDeps } from './NowPlayingHandler';
import { ensurePhoneReachabilitySweep } from './PhoneReachabilityHandler';
import { ensureInactivitySweep } from './InactivityHandler';
import { listenLocationAsk, locationAskHandlerDeps } from './LocationAskHandler';
import { ensureSosSweep } from './SosHandler';
import { listenSharedLocation, sharedLocationHandlerDeps } from './SharedLocationHandler';
import { listenTalkie, talkieHandlerDeps } from './TalkieHandler';
import { listenTogether, togetherHandlerDeps } from './TogetherHandler';

type CircleLiveSocket = Parameters<typeof listenTalkie>[0] & Parameters<typeof listenNowPlaying>[0] & Parameters<typeof listenTogether>[0];

export function listenCircleLive(
  socket: CircleLiveSocket,
  params: {
    readonly prisma: PrismaClient;
    readonly io: ServerEmitIOWithRooms;
    readonly socketToUser: ReadonlyMap<string, string>;
    readonly connectedUsers: ReadonlyMap<string, { readonly isAnonymous: boolean }>;
  },
): void {
  listenTalkie(socket, talkieHandlerDeps(params));
  listenNowPlaying(socket, nowPlayingHandlerDeps(params));
  listenSharedLocation(socket, sharedLocationHandlerDeps(params));
  listenTogether(socket, togetherHandlerDeps(params));
  listenBattery(socket, batteryHandlerDeps(params));
  listenLocationAsk(socket, locationAskHandlerDeps(params));
  ensurePhoneReachabilitySweep(params);
  ensureInactivitySweep(params);
  ensureSosSweep(params);
  ensureAlertResendSweep(params);
}
