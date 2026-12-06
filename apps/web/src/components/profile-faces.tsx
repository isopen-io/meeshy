import '@/styles/profile-faces.css';
import { useCallback, useId, useState, type ReactNode } from 'react';

import { MeeshyGlass } from '@/components/kit/meeshy-glass-tone';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { faceSearch, PROFILE_FACES, requestedFaceOf, resolveProfileFace, type ProfileFace } from '@/lib/profile/relation-face';
import { navigate, useOptionalRoute } from '@/lib/router';

/**
 * **LE SÉLECTEUR DES DEUX FACES** (#18879, #20177) — Vitrine · Actions. La face ouverte se lit dans
 * `?face=` et se réécrit EN PLACE (comme l'onglet) : changer de face n'empile pas d'historique. Hors
 * routeur (un témoin monte la vue seule), elle vit dans l'état local et l'adresse n'est pas touchée.
 */
export function useProfileFace(fallback: ProfileFace): readonly [ProfileFace, (face: ProfileFace) => void, string] {
  const route = useOptionalRoute();
  const [local, setLocal] = useState<string | null>(null);
  const idBase = useId();
  const requested = route === null ? local : requestedFaceOf(route.search);
  const active = resolveProfileFace({ requested, fallback });
  const select = useCallback(
    (face: ProfileFace) => {
      setLocal(face);
      if (route === null) return;
      const chain = faceSearch({ search: route.search, face, fallback }).toString();
      navigate(`${window.location.pathname}${chain === '' ? '' : `?${chain}`}`, true);
    },
    [fallback, route],
  );
  return [active, select, idBase] as const;
}

export const profileFacePanelId = (base: string, face: ProfileFace): string => `${base}-face-${face}`;

/**
 * Le panneau d'une face, NOMMÉ par sa face : les pastilles du sélecteur ne portent pas d'identifiant à
 * pointer, et un panneau d'onglet sans nom se lit « panneau » au lecteur d'écran, sans dire lequel.
 * Sa colonne est `minmax(0, 1fr)` : une carte de réel dont la largeur naît de sa hauteur (320×568)
 * élargissait sinon la colonne de 2 px, la barre d'onglets en `-mx-4` débordait l'écran, et chaque
 * texte du fil se recoupait autrement.
 */
export function ProfileFacePanel({ language, face, idBase, children }: { readonly language: InterfaceLanguage; readonly face: ProfileFace; readonly idBase: string; readonly children: ReactNode }) {
  return (
    <div role="tabpanel" id={profileFacePanelId(idBase, face)} aria-label={translate(language, `userProfile.relation.face.${face}`)} data-profile-face={face} className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      {children}
    </div>
  );
}

export const PROFILE_FACES_BAR_HEIGHT = 64;

export function ProfileFacesBar({
  language,
  active,
  onChange,
  accessory = null,
}: {
  readonly language: InterfaceLanguage;
  readonly active: ProfileFace;
  readonly onChange: (face: ProfileFace) => void;
  readonly accessory?: ReactNode;
}) {
  return (
    <div data-profile-faces-bar="" className="pointer-events-none absolute inset-x-0 bottom-0 z-10 px-4 pb-safe">
      <div className="pointer-events-auto mx-auto flex w-full max-w-xl items-center gap-3 pb-3">
        <MeeshyGlass tone="theme" density="dense" className="min-w-0 flex-1 rounded-full p-1">
          <div data-profile-faces="">
            <MeeshySegmented
              role="tabs"
              tone="theme"
              label={translate(language, 'userProfile.relation.faces.label')}
              value={active}
              onChange={onChange}
              options={PROFILE_FACES.map((face) => ({ id: face, title: translate(language, `userProfile.relation.face.${face}`), marker: { name: 'data-profile-face-tab', value: face } }))}
            />
          </div>
        </MeeshyGlass>
        {accessory}
      </div>
    </div>
  );
}
