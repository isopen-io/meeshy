import { lazy, Suspense, useState } from 'react';

import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { relationLevelIcon, relationLevelLabel } from '@/lib/relations/level-labels';
import type { ShareCandidate } from '@/lib/shared-locations/share-candidates';
import type { SharedLocationSharingCenter } from '@/lib/shared-locations/shared-location-sharing';
import { useRingDesign } from '@/lib/profile-decor/author-ring';
import { initialsOf } from '@/lib/view/conversation';
import { ProfileShareLocationRow } from '@/routes/user-profile-share-location';

import { Avatar } from './avatar';
import type { ViewerFace } from './map-self-card';
import { Sheet } from './sheet';

/**
 * **LA FEUILLE DE PARTAGE DE MA POSITION, PAR-DESSUS LA CARTE** (#21567, iso `ShareMyLocationSheet(recipients:)`
 * d'iOS) — plusieurs personnes, chacune avec sa ligne « Partager ma position » ou « X voit votre position… ·
 * Arrêter » (le geste de la fiche, réemployé tel quel : durée et précision dans sa feuille, la passerelle rejuge la
 * loi à chaque envoi). Sans destinataire, l'hôte lui donne mes cercles d'Ami au Sang (`shareCandidates`).
 *
 * LES RÉGLAGES DE MA POSITION (#21569, iso `UnifiedMapLocationSettingsSheet`) — ce qui part avec elle, les mêmes
 * sections que « Ce que je partage avec mes proches » de mon profil (`MeDeviceSections`), jamais redessinées,
 * chargées à la demande, sans quitter la carte.
 */

const CANDIDATE_AVATAR = 40;

function CandidateAvatar({ candidate, face }: { readonly candidate: ShareCandidate; readonly face: ViewerFace }) {
  const ring = useRingDesign(face.ring);
  const src = face.avatar ?? candidate.avatar;
  return (
    <Avatar
      initials={initialsOf(candidate.name)}
      color="var(--color-brand)"
      size={CANDIDATE_AVATAR}
      name={candidate.name}
      ring={ring}
      redundant
      {...(src === undefined ? {} : { src })}
      {...(face.presence === undefined ? {} : { presence: face.presence })}
      {...(face.mood === undefined ? {} : { mood: face.mood, moodStill: true })}
    />
  );
}

export function MapShareSheet({
  language,
  candidates,
  faceOf,
  sharing,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly candidates: readonly ShareCandidate[];
  /** Le visage décoré de chacun (contour, présence, humeur), le même que dans « Qui me voit ». */
  readonly faceOf: (userId: string) => ViewerFace;
  readonly sharing?: SharedLocationSharingCenter | null;
  readonly onClose: () => void;
}) {
  const [notice, setNotice] = useState('');
  return (
    <Sheet title={translateCircles(language, 'map.share.title')} presentation="bottom" bodyAs="div" onClose={onClose} dialogData={{ 'data-map-share-sheet': '' }}>
      <div className="grid gap-3 px-4 pb-4">
        {candidates.length === 0 ? (
          <p className="text-body" style={{ color: 'var(--color-ink-muted)' }}>
            {translateCircles(language, 'map.share.empty')}
          </p>
        ) : (
          <ul className="grid gap-3">
            {candidates.map((candidate) => (
              <li key={candidate.userId} data-map-share-candidate={candidate.userId} className="grid gap-2">
                <div className="flex items-center gap-3">
                  <CandidateAvatar candidate={candidate} face={faceOf(candidate.userId)} />
                  <span className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: 'var(--color-ink)' }}>
                    {candidate.name}
                  </span>
                  {candidate.circle === undefined ? null : (
                    <span className="shrink-0 text-caption" style={{ color: 'var(--color-ink-muted)' }}>
                      <span aria-hidden="true">{relationLevelIcon(candidate.circle)} </span>
                      {relationLevelLabel(language, candidate.circle)}
                    </span>
                  )}
                </div>
                <ProfileShareLocationRow
                  language={language}
                  person={{ id: candidate.userId, username: candidate.name, displayName: candidate.name, avatar: candidate.avatar ?? null }}
                  offered
                  onNotice={setNotice}
                  {...(sharing === undefined ? {} : { center: sharing })}
                />
              </li>
            ))}
          </ul>
        )}
        <p role="status" className="text-caption empty:hidden" style={{ color: 'var(--color-ink-muted)' }}>
          {notice}
        </p>
      </div>
    </Sheet>
  );
}

const MeDeviceSections = lazy(() => import('./me-device-sections').then((m) => ({ default: m.MeDeviceSections })));

export function MapSelfSettingsSheet({ language, onClose }: { readonly language: InterfaceLanguage; readonly onClose: () => void }) {
  return (
    <Sheet title={translateCircles(language, 'map.self.settingsTitle')} presentation="bottom" bodyAs="div" onClose={onClose} dialogData={{ 'data-map-self-settings-sheet': '' }}>
      <div className="grid gap-4 overflow-y-auto px-4 pb-4">
        <Suspense fallback={null}>
          <MeDeviceSections language={language} />
        </Suspense>
      </div>
    </Sheet>
  );
}
