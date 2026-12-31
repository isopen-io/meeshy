import { useEffect } from 'react';
import { useStore } from 'zustand/react';

import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { apiDeps } from '@/lib/api/deps';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { openIncomingShare, sayShareNotReceived } from '@/lib/share-incoming/open-incoming';
import { SHARE_FAILED_PATH, shareIdOf } from '@/lib/share-incoming/share-target';
import { enterSharedContent, type ShareEntryDeps } from '@/lib/share-incoming/web-entry';
import { takeWebShare } from '@/lib/share-incoming/web-inbox';
import { href, navigate } from '@/routes/route-table';

/**
 * LA PAGE OÙ ATTERRIT UN PARTAGE VENU D'UNE AUTRE APPLICATION (#8884) —
 * `/share`, l'adresse du `share_target` de la PWA (`lib/share-incoming/share-target.ts`).
 * Le service worker a reçu le `POST` et redirigé ici pendant qu'il en range le
 * contenu ; la page ouvre la feuille d'envoi sur ce contenu (`enterSharedContent`)
 * et s'efface vers l'accueil. Le temps qu'il arrive, un cercle ; l'écran, c'est la feuille. Un
 * partage que le worker n'a pas pu ranger se dit (#26812).
 *
 * PUBLIQUE pour la garde de session, exprès : c'est elle qui sait mettre le
 * partage en attente derrière la connexion. Privée, la garde enverrait à
 * `/login` sans `next` — et le partage, rangé mais jamais retrouvé, serait perdu.
 */
export default function ShareIncomingScreen({ deps }: { readonly deps?: Pick<ShareEntryDeps, 'source' | 'take' | 'open' | 'navigate'> }) {
  const sessionStatus = useStore(sessionStore, (state) => state.session.status);

  useEffect(() => {
    const { pathname, search } = window.location;
    const visit = new AbortController();
    void enterSharedContent({
      sessionStatus,
      source: apiDeps.source,
      take: (signal) => takeWebShare({ id: shareIdOf(search), ...(signal === undefined ? {} : { signal }) }),
      open: openIncomingShare,
      navigate: (path, replace) => navigate(path, replace),
      home: href('list'),
      address: `${pathname}${search}`,
      hasFailed: `${pathname}${search}` === SHARE_FAILED_PATH,
      sayFailed: () => void sayShareNotReceived().catch(() => undefined),
      signal: visit.signal,
      ...deps,
    }).catch(() => undefined);
    return () => visit.abort();
  }, [sessionStatus, deps]);

  return (
    <div className="grid h-dvh place-items-center pt-safe" aria-busy="true">
      <MeeshyProgressRing progress={null} label={translate(currentInterfaceLanguage(), 'media.buffering')} diameter={44} tone="theme" />
    </div>
  );
}
