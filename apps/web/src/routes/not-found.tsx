import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { suspendForInterfaceCatalog, translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { navigate } from '@/routes/route-table';

/**
 * L'ÉCRAN D'ADRESSE INCONNUE (#6341) — ses deux textes viennent du catalogue
 * d'interface, comme le reste de l'application. Contrairement à un écran
 * routé, aucune route n'a fait passer une adresse inconnue par
 * `screenPrerequisite` : `suspendForInterfaceCatalog` rejoue la même attente
 * pour ce seul cas, sous la même limite Suspense (`router.tsx`). Le libellé
 * de retour REND `pending.back`, déjà porté par le catalogue — un second
 * texte identique aurait divergé au premier lot qui n'aurait modifié que l'un
 * des deux.
 *
 * LE BLOC D'ÉTAT DU KIT (#25761) — sa sortie est un `MeeshyButton` qui montre
 * son appui ; le module est chargé à la demande par `route-table.tsx`, pour que
 * le kit ne pèse pas sur le premier pixel d'une adresse connue.
 */
export default function NotFound() {
  const langue = currentInterfaceLanguage();
  suspendForInterfaceCatalog(langue);
  return (
    <div className="grid min-h-dvh content-center p-6 pt-safe">
      <MeeshyStateBlock kind="empty" title={translate(langue, 'notFound.title')} primary={{ title: translate(langue, 'pending.back'), perform: () => navigate('/') }} />
    </div>
  );
}
