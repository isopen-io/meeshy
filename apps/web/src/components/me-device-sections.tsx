import { lazy, Suspense, useEffect } from 'react';

import { myDeviceSettingsDeps } from '@/lib/api/my-device-settings';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE MON TÉLÉPHONE DIT À MES PROCHES, DANS MON PROFIL** (#14147, #18737, #18738, #18753, #18748, #18739, #18740, #18742) — ma batterie, mon téléphone
 * injoignable, ma vérification d'inactivité, « en appel », d'où vient la détection de chute et mon heure locale, puis « dispo pour un appel » (#18743, deux choix d'un tap, le geste vaut accord), mon accord au partage de mon sommeil — sa propre section, parce qu'elle porte un accord et non un réglage, et la coupure du partage de mon mode de déplacement — sa section aussi, parce que ce qui part, à qui et comment l'arrêter se lisent avant l'interrupteur. La route `/me` n'en porte qu'UN nom, et sa carte de préchargement qu'un fichier : son budget de poids
 * est serré (`budgets.json`), chaque panneau garde son chunk et ses dépendances ici. Ouverts ensemble, ils lisent leurs
 * réglages en une réponse (`my-device-settings.ts`, #26646).
 */

/** Les chunks des panneaux, demandés ENSEMBLE à l'ouverture : les lignes de « Mon téléphone » n'attendent pas leur carte pour partir. */
const PANELS = {
  'battery-panel': () => import('./battery-panel'),
  'phone-reachability-panel': () => import('./phone-reachability-panel'),
  'inactivity-panel': () => import('./inactivity-panel'),
  'phone-call-panel': () => import('./phone-call-panel'),
  'local-time-panel': () => import('./local-time-panel'),
  'fall-panel': () => import('./fall-panel'),
  'sleep-panel': () => import('./sleep-panel'),
  'motion-panel': () => import('./motion-panel'),
  'call-availability-panel': () => import('./call-availability-panel'),
  'unwell-panel': () => import('./unwell-panel'),
  'steps-panel': () => import('./steps-panel'),
};

const MeBatterySection = lazy(() => PANELS['battery-panel']().then((m) => ({ default: m.MeBatterySection })));
const MePhoneReachabilityRow = lazy(() => PANELS['phone-reachability-panel']().then((m) => ({ default: m.MePhoneReachabilityRow })));
const MeInactivityRow = lazy(() => PANELS['inactivity-panel']().then((m) => ({ default: m.MeInactivityRow })));
const MePhoneCallRow = lazy(() => PANELS['phone-call-panel']().then((m) => ({ default: m.MePhoneCallRow })));
const MeLocalTimeRow = lazy(() => PANELS['local-time-panel']().then((m) => ({ default: m.MeLocalTimeRow })));
const MeFallRow = lazy(() => PANELS['fall-panel']().then((m) => ({ default: m.MeFallRow })));
const MeSleepSection = lazy(() => PANELS['sleep-panel']().then((m) => ({ default: m.MeSleepSection })));
const MeMotionSection = lazy(() => PANELS['motion-panel']().then((m) => ({ default: m.MeMotionSection })));
const MeCallAvailabilitySection = lazy(() => PANELS['call-availability-panel']().then((m) => ({ default: m.MeCallAvailabilitySection })));
const MeUnwellSection = lazy(() => PANELS['unwell-panel']().then((m) => ({ default: m.MeUnwellSection })));
const MeStepsSection = lazy(() => PANELS['steps-panel']().then((m) => ({ default: m.MeStepsSection })));

export function MeDeviceSections({
  language,
  deps = myDeviceSettingsDeps,
}: {
  readonly language: InterfaceLanguage;
  readonly deps?: typeof myDeviceSettingsDeps;
}) {
  useEffect(() => Object.values(PANELS).forEach((load) => void load().catch(() => undefined)), []);
  return (
    <Suspense fallback={null}>
      <MeBatterySection language={language} deps={deps}>
        <Suspense fallback={null}>
          <MePhoneReachabilityRow language={language} deps={deps} />
          <MeInactivityRow language={language} deps={deps} />
          <MePhoneCallRow language={language} deps={deps} />
          <MeLocalTimeRow language={language} deps={deps} />
          <MeFallRow language={language} />
        </Suspense>
      </MeBatterySection>
      <MeCallAvailabilitySection language={language} deps={deps} />
      <MeUnwellSection language={language} deps={deps} />
      <MeSleepSection language={language} deps={deps} />
      <MeMotionSection language={language} deps={deps} />
      <MeStepsSection language={language} deps={deps} />
    </Suspense>
  );
}
