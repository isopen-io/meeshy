import type { FastifyInstance } from 'fastify';
import { registerRelationReads } from './read';
import { registerRelationLower } from './lower';
import { registerRelationRitual } from './ritual';
import { registerRelationSettings } from './settings';
import { registerBloodBundle } from './blood-bundle';
import { registerBloodBundleListing } from './blood-bundle-listing';
import { registerRelationNowPlaying } from './nowPlaying';
import { registerRelationLocations } from './locations';
import { registerRelationLocationRequest } from './locationRequest';
import { registerRelationBloodLocation } from './bloodLocation';
import { registerRelationBattery } from './battery';
import { registerRelationBatteryAsk } from './battery-ask';
import { registerRelationLocationAsk } from './location-ask';
import { registerRelationCheck } from './relation-check';
import { registerRelationPhoneReachability } from './phone-reachability';
import { registerRelationInactivity } from './inactivity';
import { registerRelationPhoneCall } from './phone-call';
import { registerRelationFall } from './fall';
import { registerRelationSos } from './sos';
import { registerRelationSleep } from './sleep';
import { registerRelationUnwell } from './unwell';
import { registerRelationCallAvailability } from './call-availability';
import { registerRelationActivity } from './activity';
import { registerRelationMotion } from './motion';
import { registerRelationDistances } from './distances';
import { registerRelationLocalTime } from './local-time';

/**
 * `/relations` — les CERCLES (#13933) : lire ses liens, baisser ou sortir, et le rituel du
 * Sang, et les réglages par personne (#13936). Monter est l'affaire de
 * `POST /directory/friend-requests { targetLevel }`.
 */
export async function relationsRoutes(fastify: FastifyInstance): Promise<void> {
  registerRelationNowPlaying(fastify);
  registerRelationLocations(fastify);
  registerRelationLocationRequest(fastify);
  registerRelationBloodLocation(fastify);
  registerRelationBattery(fastify);
  registerRelationBatteryAsk(fastify);
  registerRelationLocationAsk(fastify);
  registerRelationCheck(fastify);
  registerRelationPhoneReachability(fastify);
  registerRelationInactivity(fastify);
  registerRelationPhoneCall(fastify);
  registerRelationFall(fastify);
  registerRelationSos(fastify);
  registerRelationSleep(fastify);
  registerRelationUnwell(fastify);
  registerRelationCallAvailability(fastify);
  registerRelationActivity(fastify);
  registerRelationMotion(fastify);
  registerRelationDistances(fastify);
  registerRelationLocalTime(fastify);
  registerRelationReads(fastify);
  registerRelationLower(fastify);
  registerRelationRitual(fastify);
  registerRelationSettings(fastify);
  registerBloodBundle(fastify);
  registerBloodBundleListing(fastify);
}
