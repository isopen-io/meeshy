import { useRef, useState } from 'react';
import { useStore } from 'zustand/react';

import { apiDeps } from '@/lib/api/deps';
import { deliverJsonFile, exportFileName, requestDataExport, type DataExportResult } from '@/lib/api/data-export';
import type { ApiResult } from '@/lib/api/http';
import { reachFailureOf, type ReachFailure } from '@/lib/api/link-failure';
import type { DeliverFileOutcome } from '@/lib/media/deliver-file';
import { sessionStore } from '@/lib/api/session';
import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { success, warning } from '@/lib/view/haptics';

import { ActionButton, ActionLink, LinkAlert, LinkPage, LinkText, ReachFailurePage, SETTINGS_EXIT, SettingsLinkFrame, SignedOutPage } from './link-page-parts';

/**
 * **`/settings/data-export` — EXPORTER SES DONNÉES** (#6725). À la
 * décommission du legacy (#6702), la rangée « Exporter mes données » visait
 * `https://meeshy.me/settings#privacy` — une adresse morte — et a été
 * MASQUÉE (#6335) plutôt que laissée inerte (loi 4). Elle revient ici, à une
 * adresse propre à la v2.
 *
 * **Une page à part, pas un panneau des réglages** : le geste télécharge un
 * fichier, ce qui mérite son propre retour et son propre état — même
 * arbitrage que `/settings/notifications` et `/account/deletion`.
 *
 * **Le geste est explicite, jamais au montage** — même règle que la
 * suppression de compte et le désabonnement (#4183) : un préchargeur qui
 * suivrait cette adresse ne doit déclencher aucun export.
 *
 * Port : `lib/api/data-export.ts`, miroir `DataExportView.swift` (iOS) —
 * sans le sélecteur JSON/CSV de la vue iOS, un contrôle qui n'a pas d'effet
 * propre (voir le doc-comment du port).
 */

export type DataExportPageDeps = {
  readonly request: () => Promise<ApiResult<DataExportResult>>;
  readonly download: (fileName: string, jsonText: string) => Promise<DeliverFileOutcome>;
};

const GATEWAY_DEPS: DataExportPageDeps = {
  request: () => requestDataExport(apiDeps),
  download: (fileName, jsonText) => deliverJsonFile(fileName, jsonText),
};

type ExportFile = { readonly fileName: string; readonly jsonText: string };

/**
 * **UN EXPORT NON LIVRÉ RESTE EN MAIN** (#7864). Une feuille de partage fermée
 * sans choix, ou une activation de geste expirée pendant la requête (la coque
 * iOS n'a que `navigator.share`), ne perdent pas l'export : la page passe à
 * « prêt », et le tap suivant — une activation neuve — livre le MÊME fichier
 * sans le redemander au serveur. « Export terminé » ne se dit que livré.
 */
type ExportState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'exporting' }
  | { readonly phase: 'done' }
  | { readonly phase: 'ready'; readonly file: ExportFile; readonly undelivered: boolean }
  | { readonly phase: 'failed'; readonly failure: ReachFailure };

type DataExportPageProps = {
  readonly signedIn: boolean;
  readonly online: boolean;
  readonly language: InterfaceLanguage;
  readonly deps: DataExportPageDeps;
};

export function DataExportPage(props: DataExportPageProps) {
  if (!props.signedIn) return <SignedOutPage language={props.language} />;
  return (
    <SettingsLinkFrame language={props.language} title={translate(props.language, 'settings.export_data')}>
      <DataExportStates {...props} />
    </SettingsLinkFrame>
  );
}

function DataExportStates({ online, language, deps }: DataExportPageProps) {
  const [state, setState] = useState<ExportState>({ phase: 'idle' });
  /** La livraison attend l'appareil : un second appui n'en lance pas une autre (#18332). */
  const [delivering, setDelivering] = useState(false);
  const inDelivery = useRef(false);

  async function runExport() {
    setState({ phase: 'exporting' });
    const result = await deps.request();
    if (!result.ok) {
      warning();
      setState({ phase: 'failed', failure: reachFailureOf(result) });
      return;
    }
    await deliver({ fileName: exportFileName(result.data.exportDate), jsonText: JSON.stringify(result.data.raw, null, 2) });
  }

  async function deliver(file: ExportFile) {
    if (inDelivery.current) return;
    inDelivery.current = true;
    setDelivering(true);
    const outcome = await deps.download(file.fileName, file.jsonText);
    inDelivery.current = false;
    setDelivering(false);
    if (outcome === 'delivered') success();
    setState(outcome === 'delivered' ? { phase: 'done' } : { phase: 'ready', file, undelivered: outcome === 'unavailable' });
  }

  if (state.phase === 'failed') {
    return <ReachFailurePage language={language} failure={state.failure} onRetry={() => setState({ phase: 'idle' })} exit={SETTINGS_EXIT} />;
  }

  const exporting = state.phase === 'exporting';

  if (state.phase === 'ready') {
    return (
      <LinkPage
        glyph="archive"
        tone="brand"
        title={translate(language, 'dataExport.ready.title')}
        body={state.undelivered ? <LinkAlert>{translate(language, 'dataExport.undelivered.body')}</LinkAlert> : undefined}
      >
        <ActionButton disabled={delivering} busy={delivering} onClick={() => void deliver(state.file)}>{translate(language, 'dataExport.action.deliver')}</ActionButton>
        <ActionLink to="settings" tone="secondary">
          {translate(language, 'linkPage.settings')}
        </ActionLink>
      </LinkPage>
    );
  }

  if (state.phase === 'done') {
    return (
      <LinkPage
        glyph="check"
        tone="success"
        title={translate(language, 'dataExport.done.title')}
      />
    );
  }

  return (
    <LinkPage
      glyph="archive"
      tone="brand"
      title={translate(language, 'dataExport.title')}
      restatesFrame
      busy={exporting}
      body={
        <>
          <LinkText>{translate(language, 'dataExport.info.body')}</LinkText>
          {online ? null : <LinkAlert>{translate(language, 'linkPage.offline.title')}</LinkAlert>}
        </>
      }
    >
      <ActionButton disabled={!online || exporting} busy={exporting} onClick={() => void runExport()}>
        {translate(language, exporting ? 'dataExport.action.exporting' : 'dataExport.action.start')}
      </ActionButton>
      <ActionLink to="settings" tone="secondary">
        {translate(language, 'linkPage.settings')}
      </ActionLink>
    </LinkPage>
  );
}

export default function DataExportScreen() {
  const online = useOnline();
  const signedIn = useStore(sessionStore, (state) => state.session.status === 'authenticated');
  return <DataExportPage signedIn={signedIn} online={online} language={currentInterfaceLanguage()} deps={GATEWAY_DEPS} />;
}
