import type { FastifyInstance } from 'fastify';
import type { CountedAggregateBlock } from '../../utils/aggregate-blocks';

/** Ce qu'une route de réglage d'appareil remet à `GET /me/device/settings` (#26646) : sa lecture, son schéma, son compteur. */
export type DeviceSettingsBlock = CountedAggregateBlock<{ readonly prisma: FastifyInstance['prisma']; readonly userId: string }>;
