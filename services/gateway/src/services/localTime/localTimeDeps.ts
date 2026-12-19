/**
 * Le câblage du relais de l'heure locale (#18739) : le cache d'ensembles de la batterie et le contexte
 * « en conversation » de la batterie — la même SyncPill.
 */
import type { PrismaClient } from '@meeshy/shared/prisma/client';
import type { ServerEmitIO } from '../../socketio/serverEmit';
import { isViewingAnyConversation } from '../../socketio/conversationViewingProbe';
import { batteryContextReaderOf } from '../battery/batteryContext';
import { batteryRelayDepsOf } from '../battery/batteryDeps';
import type { LocalTimeRelayDeps } from './localTimeRelay';

export function localTimeRelayDepsOf(params: { readonly prisma: PrismaClient; readonly io: ServerEmitIO | undefined }): LocalTimeRelayDeps {
  return {
    prisma: params.prisma,
    cache: batteryRelayDepsOf(params).cache,
    io: params.io,
    now: () => Date.now(),
    context: batteryContextReaderOf({ prisma: params.prisma, isViewing: isViewingAnyConversation }),
  };
}
