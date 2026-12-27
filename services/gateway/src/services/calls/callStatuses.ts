import { CallStatus } from '@meeshy/shared/prisma/client';

/** Miroir de `CALL_TERMINAL_STATUSES` (@meeshy/shared/types/video-call), typé sur l'enum Prisma : les deux listes avancent ensemble. */
export const TERMINAL_STATUSES: CallStatus[] = [
  CallStatus.ended,
  CallStatus.missed,
  CallStatus.rejected,
  CallStatus.failed
];

export const ACTIVE_STATUSES: CallStatus[] = [
  CallStatus.initiated,
  CallStatus.ringing,
  CallStatus.connecting,
  CallStatus.active,
  CallStatus.reconnecting
];
