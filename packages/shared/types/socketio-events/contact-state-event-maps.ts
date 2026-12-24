/**
 * Les états d'un proche que le serveur pousse à ses cercles : téléphone, heure, sommeil, santé, activité.
 * Hors d'`event-maps.ts` pour son budget de taille (#4532) ; `ServerToClientEvents` les reprend par héritage.
 */
import type { SERVER_EVENTS } from './event-names.js';
import type { PhoneReachabilityChangedEventData, PhoneReachabilityClearedEventData } from '../phone-reachability.js';
import type { InactivityAlertEventData, InactivityClearedEventData } from '../inactivity-check.js';
import type { PhoneCallEndedEventData, PhoneCallStartedEventData } from '../phone-call.js';
import type { LocalTimeClearedEventData, LocalTimeUpdatedEventData } from '../local-time.js';
import type { SleepClearedEventData, SleepUpdatedEventData } from '../sleep.js';
import type { UnwellClearedEventData, UnwellDeclaredEventData } from '../unwell.js';
import type { CallAvailabilityClearedEventData, CallAvailabilityUpdatedEventData } from '../call-availability.js';
import type { ActivityClearedEventData, ActivityUpdatedEventData } from '../activity.js';
import type { MotionClearedEventData, MotionUpdatedEventData } from '../motion.js';
import type { BloodDistanceClearedEventData, BloodDistanceUpdatedEventData } from '../blood-distance.js';

export interface ContactStateServerEvents {
  [SERVER_EVENTS.PHONE_UNREACHABLE]: (data: PhoneReachabilityChangedEventData) => void;
  [SERVER_EVENTS.PHONE_REACHABLE]: (data: PhoneReachabilityClearedEventData) => void;
  [SERVER_EVENTS.INACTIVITY_ALERT]: (data: InactivityAlertEventData) => void;
  [SERVER_EVENTS.INACTIVITY_CLEARED]: (data: InactivityClearedEventData) => void;
  [SERVER_EVENTS.PHONE_CALL_STARTED]: (data: PhoneCallStartedEventData) => void;
  [SERVER_EVENTS.PHONE_CALL_ENDED]: (data: PhoneCallEndedEventData) => void;
  [SERVER_EVENTS.LOCAL_TIME_UPDATED]: (data: LocalTimeUpdatedEventData) => void;
  [SERVER_EVENTS.LOCAL_TIME_CLEARED]: (data: LocalTimeClearedEventData) => void;
  [SERVER_EVENTS.SLEEP_UPDATED]: (data: SleepUpdatedEventData) => void;
  [SERVER_EVENTS.SLEEP_CLEARED]: (data: SleepClearedEventData) => void;
  [SERVER_EVENTS.UNWELL_DECLARED]: (data: UnwellDeclaredEventData) => void;
  [SERVER_EVENTS.UNWELL_CLEARED]: (data: UnwellClearedEventData) => void;
  [SERVER_EVENTS.CALL_AVAILABILITY_UPDATED]: (data: CallAvailabilityUpdatedEventData) => void;
  [SERVER_EVENTS.CALL_AVAILABILITY_CLEARED]: (data: CallAvailabilityClearedEventData) => void;
  [SERVER_EVENTS.ACTIVITY_UPDATED]: (data: ActivityUpdatedEventData) => void;
  [SERVER_EVENTS.ACTIVITY_CLEARED]: (data: ActivityClearedEventData) => void;
  [SERVER_EVENTS.MOTION_UPDATED]: (data: MotionUpdatedEventData) => void;
  [SERVER_EVENTS.MOTION_CLEARED]: (data: MotionClearedEventData) => void;
  [SERVER_EVENTS.BLOOD_DISTANCE_UPDATED]: (data: BloodDistanceUpdatedEventData) => void;
  [SERVER_EVENTS.BLOOD_DISTANCE_CLEARED]: (data: BloodDistanceClearedEventData) => void;
}
