import { MeeshyCodeCard } from '@/components/kit/meeshy-code-card';
import { Sheet } from '@/components/sheet';
import { translateLinkFamilies } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { addressHost } from '@/lib/links/hub-face';

/**
 * Un QR en grand (K31) : la feuille centrée du kit, qui porte le mouvement, la croix, Échap et le retour.
 * Le QR encode l'adresse canonique ; `label` nomme ce qu'il ouvre, mon profil par défaut, un lien sinon.
 */
export function LinksCodeSheet({
  language,
  url,
  label,
  onClose,
}: {
  readonly language: InterfaceLanguage;
  readonly url: string;
  readonly label?: string | undefined;
  readonly onClose: () => void;
}) {
  const title = label ?? translateLinkFamilies(language, 'links.face.profile.codeLabel');
  return (
    <Sheet
      title={title}
      presentation="centered"
      bodyAs="div"
      closeLabel={translateLinkFamilies(language, 'links.face.profile.close')}
      dialogData={{ 'data-links-code-sheet': '' }}
      onClose={onClose}
    >
      <div className="grid justify-items-center px-4 pb-4 pt-1">
        <MeeshyCodeCard payload={url} label={title} caption={addressHost(url)} size={220} />
      </div>
    </Sheet>
  );
}
