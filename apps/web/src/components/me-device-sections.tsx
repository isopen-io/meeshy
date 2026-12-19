import { lazy, Suspense } from 'react';

import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **CE QUE MON TÉLÉPHONE DIT À MES PROCHES, DANS MON PROFIL** (#14147, #18737, #18738, #18753, #18748, #18739, #18740, #18742) — ma batterie, mon téléphone
 * injoignable, ma vérification d'inactivité, « en appel », d'où vient la détection de chute et mon heure locale, puis « dispo pour un appel » (#18743, deux choix d'un tap, le geste vaut accord), mon accord au partage de mon sommeil — sa propre section, parce qu'elle porte un accord et non un réglage, et la coupure du partage de mon mode de déplacement — sa section aussi, parce que ce qui part, à qui et comment l'arrêter se lisent avant l'interrupteur. La route `/me` n'en porte qu'UN nom, et sa carte de préchargement qu'un fichier : son budget de poids
 * est serré (`budgets.json`), chaque panneau garde son chunk et ses dépendances ici.
 */
const MeBatterySection = lazy(() => import('./battery-panel').then((m) => ({ default: m.MeBatterySection })));
const MePhoneReachabilityRow = lazy(() => import('./phone-reachability-panel').then((m) => ({ default: m.MePhoneReachabilityRow })));
const MeInactivityRow = lazy(() => import('./inactivity-panel').then((m) => ({ default: m.MeInactivityRow })));
const MePhoneCallRow = lazy(() => import('./phone-call-panel').then((m) => ({ default: m.MePhoneCallRow })));
const MeLocalTimeRow = lazy(() => import('./local-time-panel').then((m) => ({ default: m.MeLocalTimeRow })));
const MeFallRow = lazy(() => import('./fall-panel').then((m) => ({ default: m.MeFallRow })));
const MeSleepSection = lazy(() => import('./sleep-panel').then((m) => ({ default: m.MeSleepSection })));
const MeMotionSection = lazy(() => import('./motion-panel').then((m) => ({ default: m.MeMotionSection })));
const MeCallAvailabilitySection = lazy(() => import('./call-availability-panel').then((m) => ({ default: m.MeCallAvailabilitySection })));
const MeUnwellSection = lazy(() => import('./unwell-panel').then((m) => ({ default: m.MeUnwellSection })));
const MeStepsSection = lazy(() => import('./steps-panel').then((m) => ({ default: m.MeStepsSection })));

export function MeDeviceSections({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <Suspense fallback={null}>
      <MeBatterySection language={language}>
        <Suspense fallback={null}>
          <MePhoneReachabilityRow language={language} />
          <MeInactivityRow language={language} />
          <MePhoneCallRow language={language} />
          <MeLocalTimeRow language={language} />
          <MeFallRow language={language} />
        </Suspense>
      </MeBatterySection>
      <MeCallAvailabilitySection language={language} />
      <MeUnwellSection language={language} />
      <MeSleepSection language={language} />
      <MeMotionSection language={language} />
      <MeStepsSection language={language} />
    </Suspense>
  );
}
