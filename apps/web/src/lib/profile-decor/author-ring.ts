import { createContext, useContext, useEffect, useMemo, useState } from 'react';

import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import type { ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import { knownRingOf } from '@/lib/people/known-people-reads';
import { hereKeyOf } from '@/lib/view/use-conversation-viewing';

import { recordOf, servedRingOf } from './served-ring';

export { servedRingOf };

/**
 * **LE CONTOUR D'UN AUTEUR, HORS PROFIL** (#10713) — la passerelle sert le
 * décor équipé (`profileDecor`, la MÊME forme que sur `/me` et le profil public)
 * avec le participant, en charge ADDITIVE : un participant qui n'en porte pas
 * (ancienne passerelle, anonyme, contour illisible) n'a simplement pas de
 * contour.
 *
 * **LE DESSIN ARRIVE APRÈS L'ÉCRAN** (#25610). Le catalogue des dessins pèse
 * 667 Ko construit : importé statiquement ici, il passait avant la visionneuse
 * de story, le fil, la liste et le flux. Il se charge donc par `import()`
 * (`ring-design.ts`) : l'avatar se peint d'abord sobre, dans la MÊME empreinte
 * (`AvatarRingFrame` garde la taille demandée — aucun saut de mise en page), et
 * le contour se pose à l'arrivée du chunk. Une fois chargé, tout avatar monté
 * ensuite porte son contour `builtin` dès son premier rendu ; un contrat
 * officiel apparaît à son arrivée, jamais une erreur.
 */

type RingDesignModule = typeof import('./ring-design');

let ringModule: RingDesignModule | null = null;
let ringModuleLoading: Promise<RingDesignModule> | null = null;

/** Charge la moitié lourde (le catalogue des dessins) ; une seule fois par session. */
export const preloadRingDesigns = (): Promise<RingDesignModule> =>
  (ringModuleLoading ??= import('./ring-design').then((loaded) => {
    ringModule = loaded;
    return loaded;
  }));

/** Les contours `official` déjà résolus : un par contrat équipé, borné par le catalogue servi. */
const officialDesigns = new Map<string, AvatarRingDesign>();

const ringKeyOf = (item: ServedProfileDecorItem): string => `${item.origin}/${item.pack}/${item.item}/${item.contract ?? ''}`;

const ringDesignNow = (item: ServedProfileDecorItem | null): AvatarRingDesign | null =>
  item === null ? null : (officialDesigns.get(ringKeyOf(item)) ?? ringModule?.ringDesignNow(item) ?? null);

/** Les contours des participants d'une conversation, sous la clé que l'avatar d'auteur reçoit (`hereKeyOf`). */
export function ringsByAuthor(participants: readonly unknown[] | undefined): ReadonlyMap<string, ServedProfileDecorItem> {
  const rings = new Map<string, ServedProfileDecorItem>();
  for (const participant of participants ?? []) {
    const ring = servedRingOf(participant);
    const key = hereKeyOf(recordOf(participant));
    if (ring !== null && key !== undefined) rings.set(key, ring);
  }
  return rings;
}

const NO_RINGS: ReadonlyMap<string, ServedProfileDecorItem> = new Map();

/** Posé par l'écran de fil, lu par chaque avatar d'auteur. Hors d'un fil : aucun contour. */
export const AuthorRingsContext = createContext<ReadonlyMap<string, ServedProfileDecorItem>>(NO_RINGS);

/** Le dessin du contour servi, à poser sur `Avatar.ring` ; `null` sans contour. */
export function useRingDesign(item: ServedProfileDecorItem | null): AvatarRingDesign | null {
  const [, settle] = useState(0);
  const design = ringDesignNow(item);
  const key = item === null ? '' : ringKeyOf(item);
  const missing = item !== null && design === null;

  useEffect(() => {
    if (!missing || item === null) return undefined;
    let live = true;
    void preloadRingDesigns()
      .then((loaded) => loaded.loadRingDesign(item))
      .then((loaded) => {
        if (loaded !== null && item.origin !== 'builtin' && item.contract !== null) officialDesigns.set(key, loaded);
        if (live && loaded !== null) settle((count) => count + 1);
      });
    return () => {
      live = false;
    };
    // La clé primitive, jamais l'objet : un hôte qui reconstruit l'item à chaque rendu ne relance rien.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, missing]);

  return design;
}

/**
 * Le contour d'un auteur du fil : celui des participants de la conversation
 * d'abord (le plus frais), sinon celui servi AVEC son message
 * (`sender.profileDecor`, liste et `message:new`) — un auteur hors des
 * participants chargés (au plus 100 dans la fiche) garde ainsi le sien. Une
 * surface qui n'a que l'identifiant (la frappe, `typing-roster-cell.tsx`) lit
 * enfin le cache de personnes (#23240).
 */
export function useAuthorRing(authorId: string | undefined, sender?: unknown): AvatarRingDesign | null {
  const rings = useContext(AuthorRingsContext);
  const carried = useMemo(() => servedRingOf(sender), [sender]);
  const known = useMemo(() => knownRingOf(authorId), [authorId]);
  return useRingDesign((authorId === undefined ? undefined : rings.get(authorId)) ?? carried ?? known);
}
