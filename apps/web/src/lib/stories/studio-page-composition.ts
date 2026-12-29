import type { StudioPage } from './studio-page';

/**
 * **UNE PAGE DU STUDIO, TELLE QUE LE COMPOSEUR DE SCÈNE LA LIT** — la même pour
 * l'aperçu et pour la publication : seules les ADRESSES varient (URL locale ou
 * identité serveur). Un média sans adresse n'y entre pas ; `story-document.ts`
 * retient les champs qu'une scène porte.
 *
 * Le calque ne donne que les siens : un fond passé devant garde son cadre et sa
 * coupe dans le brouillon, sans qu'ils s'appliquent à un objet posé.
 */
export function studioPageComposition<A>(
  page: StudioPage,
  at: { readonly background: A | undefined; readonly overlay: A | undefined; readonly sound: A | undefined },
) {
  const { id, texts, background, overlay, sound, duration, opening, closing } = page;
  return {
    id,
    texts,
    ...(background !== null && at.background !== undefined ? { background: { ...background, source: at.background } } : {}),
    ...(overlay !== null && at.overlay !== undefined
      ? {
          overlay: {
            source: at.overlay,
            mediaType: overlay.mediaType,
            aspectRatio: overlay.aspectRatio,
            pose: overlay.pose,
            timing: overlay.timing,
            filter: overlay.filter,
          },
        }
      : {}),
    ...(sound !== null && at.sound !== undefined ? { sound: { source: at.sound, plane: sound.plane } } : {}),
    ...(duration !== undefined ? { duration } : {}),
    ...(opening !== undefined ? { opening } : {}),
    ...(closing !== undefined ? { closing } : {}),
  };
}
