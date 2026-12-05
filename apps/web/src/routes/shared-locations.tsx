import { SharedLocationsMap } from '@/components/shared-locations-map';
import { MAP_PERSON_PARAM, MAP_SHARING_PARAM } from '@/lib/shared-locations/map-person';
import { useOptionalRoute } from '@/lib/router';
import { PushedScreenHeader } from '@/routes/pushed-screen-header';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { useCirclesCatalog } from '@/lib/use-circles-catalog';

/**
 * **LES POSITIONS QUE MES LIENS ME PARTAGENT** (#16984) — `/positions`, la carte des
 * partages temporaires reçus (spec cercles § 1.3, § 1.5). Le web reçoit sans émettre :
 * la page le dit (voir `SharedLocationsMapView`). L'écran n'ajoute rien à la carte, il
 * lui donne un titre et un retour vers « Découvrir › Cercles », où l'on choisit à qui
 * on ouvre quoi.
 */
export function SharedLocationsHeader({ title = '' }: { readonly title?: string }) {
  return <PushedScreenHeader to="discover" title={title} />;
}

export default function SharedLocationsScreen() {
  const language = currentInterfaceLanguage();
  const ready = useCirclesCatalog(language);
  /* `?person=<id>` : la carte ouverte depuis la fiche de cette personne (#18881) ; absent, la carte de tous mes proches. */
  const search = useOptionalRoute()?.search;
  const person = search?.get(MAP_PERSON_PARAM) ?? '';
  /* `?share=1` : « Ma position » de mon profil (#21567) — centrée sur moi, la feuille de partage ouverte. */
  const openSharing = search?.get(MAP_SHARING_PARAM) === '1';
  return (
    <main className="relative flex min-h-dvh flex-col gap-4 pb-8 pt-safe">
      <SharedLocationsHeader title={ready ? translateCircles(language, 'positions.title') : ''} />
      <div className="px-4">
        <SharedLocationsMap key={person} language={language} openSharing={openSharing} {...(person === '' ? {} : { focusUserId: person })} />
      </div>
    </main>
  );
}
