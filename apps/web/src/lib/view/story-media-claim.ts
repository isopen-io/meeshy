import { useEffect } from 'react';

import { mediaCoordinator, type MediaCoordinator } from './media-coordinator';

/**
 * LE LECTEUR DE STORY RÉCLAME LA LECTURE (#9586) — miroir de
 * `StoryMediaCoordinator.shared.activate` à l'apparition de `StoryViewerView`
 * (iOS) : ouvrir une story arrête ce qui jouait ailleurs (tuile vidéo sonore,
 * vocal, lecteur natif d'un commentaire).
 *
 * La réclamation vaut pour le LECTEUR, pas pour l'élément `<video>` : une story
 * d'image, de texte ou une scène v3 s'ouvre aussi par-dessus ce qui jouait. Son
 * rappel de pause ne fait rien ICI : un média lancé APRÈS l'ouverture (le vocal
 * ou la vidéo d'un commentaire) prend l'exclusivité, et c'est
 * `useInterruptionsFreezeStory` qui fige alors la story — minuterie ET son —
 * jusqu'à ce que ce média rende la main (#24148, qui retourne le « la story
 * continue » de #9821 : la scène jouait avec son son par-dessus le vocal). Le
 * démontage rend l'exclusivité, et ne la retire à personne d'autre (`release`
 * est sans effet sur un autre actif).
 */
const STORY_VIEWER_CLAIM_PREFIX = 'story-viewer#';
const storyClaims = { next: 0 };

/** La clé que réclame le lecteur de story lui-même — tout AUTRE actif est un média lancé par-dessus. */
export function isStoryViewerClaim(id: string): boolean {
  return id.startsWith(STORY_VIEWER_CLAIM_PREFIX);
}

export function useStoryMediaClaim(coordinator: MediaCoordinator = mediaCoordinator): void {
  useEffect(() => {
    storyClaims.next += 1;
    const key = `${STORY_VIEWER_CLAIM_PREFIX}${storyClaims.next}`;
    coordinator.claim(key, () => undefined);
    return () => coordinator.release(key);
  }, [coordinator]);
}
