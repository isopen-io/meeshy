import { lazy, Suspense } from 'react';

import { AppBadge } from './app-badge';
import { AvatarCirclesMount } from './avatar-circles-mount';
import { BatteryMount } from './battery-mount';
import { BringRingMount } from './bring-ring-mount';
import { FallMount } from './fall-mount';
import { GamePhotoAlertMount } from './game-photo-alert-mount';
import { InactivityMount } from './inactivity-mount';
import { ListeningMount } from './listening-mount';
import { LocalTimeMount } from './local-time-mount';
import { PeekersSheetMount } from './peekers-sheet-mount';
import { PhoneCallMount } from './phone-call-mount';
import { PhoneReachabilityMount } from './phone-reachability-mount';
import { PublicationImageHost } from './publication-image-host';
import { SleepMount } from './sleep-mount';
import { SosMount } from './sos-mount';
import { MotionMount } from './motion-mount';
import { BloodDistanceMount } from './blood-distance-mount';
import { SceneExportTray } from './scene-export-tray';
import { SharedLocationSharingMount } from './shared-location-sharing-mount';
import { StepsMount } from './steps-mount';
import { CallAvailabilityMount } from './call-availability-mount';
import { TalkieMount } from './talkie-mount';
import { TogetherMount } from './together-mount';
import { UnwellMount } from './unwell-mount';

/**
 * LE CHROME DIFFÉRÉ DE LA COQUILLE (W4 #7221, #10174) — ce qui vaut sur TOUTES les routes sans peindre le premier
 * pixel, chargé en UN chunk à la demande : le badge des non-lus (`app-badge.tsx`) et l'hôte des invitations à
 * immortaliser, armé au repos (`game-photo-alert-mount.tsx`), et le bandeau des exports de publication en cours
 * (`scene-export-tray.tsx`, #13873), et l'atelier de carte d'« Imager » une publication
 * (`publication-image-host.tsx`, #16393), et l'écran de sonnerie du Bring (`bring-ring-mount.tsx`, #13936), et la voix d'un Proche qui parle
 * (`talkie-mount.tsx`, #16638), et ce qu'écoutent mes Proches et mes Sangs (`listening-mount.tsx`, #16729), et la séance « ensemble »
 * (`together-mount.tsx`, #17055), et mon partage de position qui reprend au chargement (`shared-location-sharing-mount.tsx`, #18345),
 * et le guet qui rappelle le bandeau du joueur quand un acte, l'Offrande ou la Flamme change (`use-banner-recall.ts`, #17366),
 * et la batterie de mes Proches et de mes Sangs (`battery-mount.tsx`, #14147), et leur téléphone injoignable
 * (`phone-reachability-mount.tsx`, #18737), et l'alerte d'inactivité de mes Sangs (`inactivity-mount.tsx`, #18738), et « en appel » (`phone-call-mount.tsx`, #18753), et la chute détectée (`fall-mount.tsx`, #18748), et l'heure locale de mes Amis, la mienne rapportée (`local-time-mount.tsx`, #18739), et le sommeil déduit de mes Proches (`sleep-mount.tsx`, #18740), et le mode de déplacement de mes Sangs (`motion-mount.tsx`, #18742), et leur distance (`blood-distance-mount.tsx`, #18752), et « je ne me sens pas bien » de mes Sangs (`unwell-mount.tsx`, #18749), et leurs pas du jour (`steps-mount.tsx`, #18750), et « dispo pour un appel » de mes Amis (`call-availability-mount.tsx`, #18743), et le SOS de mes Sangs, sa carte et ses accusés (`sos-mount.tsx`, #14148, #21115), et « Mes cercles » relu au démarrage pour la pastille de cercle des avatars (`avatar-circles-mount.tsx`).
 * Et la modale « qui épie », qu'un toucher sur 👀 demande (`peekers-sheet-mount.tsx`, #26295).
 * L'entrée n'en connaît qu'un nom.
 */
/** Le guet du rappel emporte les lois du Jeu : son chunk se charge à part, et la coquille ne porte même pas son nom. */
const BannerRecallMount = lazy(() => import('@/lib/view/use-banner-recall').then((m) => ({ default: m.BannerRecallMount })));

export function DeferredChrome({ routeKey, signedIn }: { readonly routeKey: string; readonly signedIn: boolean }) {
  return (
    <>
      <AppBadge />
      <GamePhotoAlertMount routeKey={routeKey} signedIn={signedIn} />
      <SceneExportTray />
      <PublicationImageHost />
      <PeekersSheetMount routeKey={routeKey} />
      <BringRingMount signedIn={signedIn} />
      <TalkieMount signedIn={signedIn} />
      <ListeningMount signedIn={signedIn} />
      <TogetherMount signedIn={signedIn} />
      <SharedLocationSharingMount signedIn={signedIn} />
      <BatteryMount signedIn={signedIn} />
      <AvatarCirclesMount signedIn={signedIn} />
      <PhoneReachabilityMount signedIn={signedIn} />
      <InactivityMount signedIn={signedIn} />
      <PhoneCallMount signedIn={signedIn} />
      <LocalTimeMount signedIn={signedIn} />
      <SleepMount signedIn={signedIn} />
      <MotionMount signedIn={signedIn} />
      <BloodDistanceMount signedIn={signedIn} />
      <FallMount signedIn={signedIn} />
      <SosMount signedIn={signedIn} />
      <UnwellMount signedIn={signedIn} />
      <StepsMount signedIn={signedIn} />
      <CallAvailabilityMount signedIn={signedIn} />
      <Suspense fallback={null}>
        <BannerRecallMount signedIn={signedIn} />
      </Suspense>
    </>
  );
}
