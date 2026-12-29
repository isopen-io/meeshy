import { useCallback, useState, type MouseEvent } from 'react';

import { AddressTicket } from '@/components/address-ticket';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { useProfileNextCatalog } from '@/components/profile-relation-face';
import type { ServedAddressView } from '@/lib/api/public-profile';
import { translate } from '@/lib/i18n-catalog';
import { fillProfileNext } from '@/lib/i18n-profile-next-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { addressHost } from '@/lib/links/hub-face';

/**
 * **« SES ADRESSES » SUR LA VITRINE D'UN AUTRE** (#19177) — les billets de « Mes liens » (#18880), dans l'ordre
 * servi. La passerelle a déjà filtré par NOTRE cercle ; ce qu'elle garde fermé ne s'annonce pas, ni par un cadenas ni
 * par un compte (loi 4 de la planche, #19674). Le lien suivi prime : c'est lui qui compte la visite pour elle.
 *
 * **« TU QUITTES MEESHY » PRÉCÈDE TOUTE SORTIE** (#19340) : le toucher ouvre la confirmation, qui nomme l'hôte ; seul
 * « Continuer » ouvre l'adresse, dans le geste même (un `window.open` hors du geste serait bloqué).
 */
export function ProfileAddressesSection({ language, addresses }: { readonly language: InterfaceLanguage; readonly addresses: readonly ServedAddressView[] | undefined }) {
  const catalog = useProfileNextCatalog(language);
  const [leaving, setLeaving] = useState<ServedAddressView | null>(null);
  const stay = useCallback(() => setLeaving(null), []);
  if (catalog === null || addresses === undefined || addresses.length === 0) return null;
  return (
    <section data-profile-addresses="" className="grid min-w-0 gap-3" lang={language}>
      <MeeshySectionHeader title={fillProfileNext(catalog, 'profileReach.addresses.title')} count={addresses.length} level={2} />
      <ul className="scrollbar-none -mx-4 flex snap-x gap-3 overflow-x-auto px-4 pb-1">
        {addresses.map((address) => (
          <li key={address.id} data-profile-address={address.id} className="w-44 shrink-0 snap-start">
            <a
              href={address.trackedPath ?? address.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(event: MouseEvent<HTMLAnchorElement>) => {
                event.preventDefault();
                setLeaving(address);
              }}
              aria-label={`${address.title}, ${addressHost(address.url)}`}
              className="btn-press block rounded-card focus-visible:outline-2 focus-visible:outline-offset-2"
              style={{ outlineColor: 'var(--color-ios-brand)' }}
            >
              <AddressTicket title={address.title} url={address.url} glyph={address.glyph} />
            </a>
          </li>
        ))}
      </ul>
      {leaving === null ? null : (
        <ConfirmDialog
          name="leaveMeeshy"
          title={fillProfileNext(catalog, 'profileReach.leave.title')}
          body={fillProfileNext(catalog, 'profileReach.leave.body', { host: addressHost(leaving.url) })}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={fillProfileNext(catalog, 'profileReach.leave.continue')}
          tone="default"
          onCancel={stay}
          onConfirm={() => {
            window.open(leaving.trackedPath ?? leaving.url, '_blank', 'noopener,noreferrer');
            stay();
          }}
        />
      )}
    </section>
  );
}
