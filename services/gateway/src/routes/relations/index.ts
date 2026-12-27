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
import { registerRelationStates } from './states';
import { bloodLocationSettingsBlock } from '../me/location-settings-read';

/**
 * `/relations` — les CERCLES (#13933) : lire ses liens, baisser ou sortir, et le rituel du
 * Sang, et les réglages par personne (#13936). Monter est l'affaire de
 * `POST /directory/friend-requests { targetLevel }`.
 */
export async function relationsRoutes(fastify: FastifyInstance): Promise<void> {
  registerRelationLocations(fastify);
  registerRelationLocationRequest(fastify);
  registerRelationBloodLocation(fastify);
  registerRelationBatteryAsk(fastify);
  registerRelationLocationAsk(fastify);
  registerRelationCheck(fastify);

  // Chaque route d'état rend ce qu'elle sert : c'est de là, et de nulle part ailleurs, que se composent
  // les lectures groupées (`/states`, #26659 ; `/:userId/settings?include=`, #26646).
  const nowPlaying = registerRelationNowPlaying(fastify);
  const battery = registerRelationBattery(fastify);
  const phoneReachability = registerRelationPhoneReachability(fastify);
  const inactivity = registerRelationInactivity(fastify);
  const phoneCall = registerRelationPhoneCall(fastify);
  const fall = registerRelationFall(fastify);
  const sos = registerRelationSos(fastify);
  const sleep = registerRelationSleep(fastify);
  const unwell = registerRelationUnwell(fastify);
  const callAvailability = registerRelationCallAvailability(fastify);
  const activity = registerRelationActivity(fastify);
  const motion = registerRelationMotion(fastify);
  const distances = registerRelationDistances(fastify);
  const localTime = registerRelationLocalTime(fastify);
  registerRelationStates(fastify, {
    activity: activity.states,
    battery: battery.states,
    'call-availability': callAvailability.states,
    distances,
    falls: fall.states,
    inactivity: inactivity.states,
    'local-times': localTime,
    motion: motion.states,
    'now-playing': nowPlaying,
    'phone-calls': phoneCall.states,
    'phone-reachability': phoneReachability.states,
    sleep: sleep.states,
    sos,
    unwell: unwell.states,
  });

  registerRelationReads(fastify);
  registerRelationLower(fastify);
  registerRelationRitual(fastify);
  registerRelationSettings(fastify, {
    activity: activity.personSettings,
    battery: battery.personSettings,
    'blood-location': bloodLocationSettingsBlock(fastify),
    'call-availability': callAvailability.personSettings,
    fall: fall.personSettings,
    inactivity: inactivity.personSettings,
    motion: motion.personSettings,
    'phone-call': phoneCall.personSettings,
    'phone-reachability': phoneReachability.personSettings,
    sleep: sleep.personSettings,
    unwell: unwell.personSettings,
  });
  registerBloodBundle(fastify);
  registerBloodBundleListing(fastify);
}
