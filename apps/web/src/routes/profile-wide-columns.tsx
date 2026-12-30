import { useEffect, useState, type ReactNode } from 'react';

import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { translate } from '@/lib/i18n-catalog';
import { loadLinkFamiliesCatalog } from '@/lib/i18n-link-families-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { LinksFace } from '@/routes/links-face';

function useLinkFamiliesReady(language: InterfaceLanguage): boolean {
  const [ready, setReady] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    let live = true;
    void loadLinkFamiliesCatalog(language).then(
      () => {
        if (live) setReady(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  return ready === language;
}

function Column({ face, title, children }: { readonly face: 'liens' | 'actions'; readonly title: string; readonly children: ReactNode }) {
  return (
    <section data-me-face={face} aria-label={title} className="grid min-w-0 grid-cols-[minmax(0,1fr)] content-start gap-6">
      <MeeshySectionHeader title={title} level={2} />
      {children}
    </section>
  );
}

/**
 * **MES LIENS ET MES ACTIONS À CÔTÉ DE MA VITRINE** (#19345, `Web-Moi.jpg`) — au-delà de 1024 px, `/me` montre ses
 * trois faces ensemble, sans sélecteur. Rien n'est réécrit : la face Liens est celle de `/links`, les actions sont les
 * sections que le téléphone garde sous ses Détails.
 */
export function ProfileWideColumns({ language, actions }: { readonly language: InterfaceLanguage; readonly actions: ReactNode }) {
  const linksReady = useLinkFamiliesReady(language);
  return (
    <>
      <Column face="liens" title={translate(language, 'root.menu.links')}>
        {linksReady ? <LinksFace language={language} /> : null}
      </Column>
      <Column face="actions" title={translate(language, 'userProfile.relation.face.actions')}>
        {actions}
      </Column>
    </>
  );
}
