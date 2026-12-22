import { useEffect, useState, useSyncExternalStore } from 'react';

import { clearDepartureNotice, DEPARTURE_NOTICE_MS, departureNotice, subscribeDepartureNotice } from '@/lib/view/departure-notice';

import { LiveAnnouncement } from './live-announcement';

/**
 * LA CONFIRMATION D'UN ÉCRAN QUI S'EST FERMÉ (#21855), posée sur l'écran d'arrivée. Le
 * texte entre APRÈS le montage : la région existe vide d'abord, sinon un lecteur d'écran
 * ne l'annoncerait pas. Il se retire seul, au terme d'une annonce du lecteur de story.
 */
export default function DepartureNoticeHost() {
  const left = useSyncExternalStore(subscribeDepartureNotice, departureNotice, () => '');
  const [shown, setShown] = useState('');
  useEffect(() => {
    const entering = setTimeout(() => setShown(left), 0);
    if (left === '') return () => clearTimeout(entering);
    const leaving = setTimeout(() => clearDepartureNotice(left), DEPARTURE_NOTICE_MS);
    return () => {
      clearTimeout(entering);
      clearTimeout(leaving);
    };
  }, [left]);
  return <LiveAnnouncement text={shown} tone="neutral" marker="departure" anchoring="fixed" />;
}
