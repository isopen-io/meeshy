import { useQuery } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useState } from 'react';
import { useStore } from 'zustand/react';

import { adminIdentityQueryOptions } from '@/lib/api/admin';
import { canEnterAdmin } from '@/lib/admin/sections';
import { performPreferenceEdit, type PreferenceActionDeps } from '@/lib/api/app-preferences-actions';
import { appPreferencesQueryOptions, type PreferencesPatch, type ThemeMode } from '@/lib/api/app-preferences';
import { accountSwitcher, accountVault, signOutOfThisDevice } from '@/lib/api/device-accounts';
import { apiDeps } from '@/lib/api/deps';
import { appQueryClient } from '@/lib/api/query-client';
import { sessionStore } from '@/lib/api/session';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useDeviceTranslationSetting } from '@/lib/device-translation/use-device-translation-setting';
import { loadDeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import {
  currentInterfaceLanguage,
  followBrowserInterfaceLanguage,
  interfaceLanguageChoice,
  setInterfaceLanguage,
  type InterfaceLanguage,
} from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { useDevicePushRow } from '@/lib/push/use-device-push';
import { annexUnfoldedFor } from '@/lib/settings/strata';
import { settingRequestedIn } from '@/lib/view/setting-focus';
import { useSettingFocusFromAddress } from '@/lib/view/use-setting-focus';
import { currentThemePreference, setThemePreference, type ThemePreference } from '@/lib/scheme';
import { href, navigate } from '@/routes/route-table';
import { AccountSwitcherSheet, SwitchAccountButton } from '@/routes/settings-accounts';
import { CircleNotifySection } from '@/routes/settings-circle-notify';
import { PublisherPageSection } from '@/routes/settings-publisher-page';
import { SettingsStrata } from '@/routes/settings-strata';
import { VoiceSection } from '@/routes/settings-voice';
import {
  AboutSection,
  AccountSection,
  AppearanceSection,
  DataSection,
  DeleteAccountButton,
  E2EE_DEVICES_PANEL,
  InterfaceFeaturesSection,
  LICENCES_PANEL,
  LogoutButton,
  MediaSection,
  NotificationsSection,
  PACKS_PANEL,
  SECURITY_PANEL,
  SECURITY_PANEL_PARAM,
  PrivacySection,
  ProfileCard,
  SettingsHeaderBar,
  SettingsOfflineNotice,
  SettingsContent,
  type BooleanPreference,
  type PreferencesView,
} from '@/routes/settings-sections';

/**
 * **LES RÉGLAGES** (#5563) — miroir `SettingsView.swift`. Remplace l'écran
 * d'attente de #6214.
 *
 * **Chaque contrôle a un effet mesurable** :
 *  - le THÈME bascule à chaud (`setThemePreference`, une classe sur `<html>`)
 *    et persiste sur l'appareil — le script d'amorçage le relit avant la
 *    première peinture ; il est AUSSI écrit dans `application.theme`, que les
 *    autres appareils relisent (iOS, `ThemeManager.observeRemoteThemeSync`) ;
 *  - la LANGUE DE L'INTERFACE se pose à chaud : la racine remonte l'arbre sous
 *    la nouvelle langue (`main.tsx § InterfaceLanguageRoot`) ;
 *  - les BASCULES sont optimistes et se défont sur un refus
 *    (`lib/api/app-preferences-actions.ts`) ; la passerelle les obéit ;
 *  - la DÉCONNEXION purge la session d'abord, puis prévient la passerelle
 *    (`auth.ts#logout`), et mène à l'écran de connexion.
 *
 * **Cache d'abord.** Les réglages lus viennent du cache de requêtes persisté :
 * rouvrir l'écran les peint au premier rendu, et le squelette n'existe que
 * pour un cache vide. Le thème et la langue ne dépendent d'aucun réseau.
 */

/**
 * LE VOLET SÉCURITÉ (#6720) — chargé à la demande, AVEC son catalogue : l'écran
 * des sessions ne pèse rien tant qu'on ne l'ouvre pas, ni sur la première
 * peinture, ni sur l'écran des réglages.
 */
const SettingsSecurity = lazy(() =>
  import('@/routes/settings-security').then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSecurityScreen(language);
    return { default: () => <module.SettingsSecurityScreen language={language} /> };
  }),
);

/**
 * « MES APPAREILS CHIFFRÉS » (#13013) — poussé depuis la Sécurité, chargé à la
 * demande avec le catalogue des sessions.
 */
const SettingsE2eeDevices = lazy(() =>
  import('@/routes/settings-e2ee-devices').then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareE2eeDevicesScreen(language);
    return { default: () => <module.SettingsE2eeDevicesScreen language={language} /> };
  }),
);

/**
 * LE VOLET DES PACKS (#10149) — la Boutique des stickers et celle des cadres
 * du jeu, chargées à la demande AVEC leurs libellés.
 */
const SettingsPacks = lazy(() =>
  import('@/routes/settings-packs').then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsPacks(language);
    return { default: () => <module.SettingsPacksScreen language={language} /> };
  }),
);

/**
 * LES LICENCES (#14628) — la licence de Meeshy, l'offre de source au commit du
 * bundle et le texte de l'AGPL-3.0, chargés à la demande AVEC leurs libellés :
 * le texte de la licence ne pèse rien tant qu'on n'ouvre pas le volet.
 */
const SettingsLicences = lazy(() =>
  import('@/routes/settings-licences').then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsLicences(language);
    return { default: () => <module.SettingsLicencesScreen language={language} /> };
  }),
);

const THEME_MODE: Readonly<Record<ThemePreference, ThemeMode>> = { system: 'auto', light: 'light', dark: 'dark' };

const actionDeps = (): PreferenceActionDeps => ({
  ...apiDeps,
  queryClient: appQueryClient,
  isOnline: () => navigator.onLine,
});

const togglePatch = (key: BooleanPreference, value: boolean): PreferencesPatch => ({ [key]: value });

const notices = {
  offline: 'settings.offline.body',
  refused: 'settings.save.error',
} as const satisfies Readonly<Record<string, InterfaceCatalogKey>>;

/**
 * Le volet demandé, lu sur l'adresse à chaque rendu — le routeur rend l'écran
 * à nouveau à chaque changement de requête (`router.tsx`, `<Screen key>` hors
 * mémo). Lu ici plutôt que par `useSearch` : l'import du routeur ajoutait son
 * chunk à la liste que l'entrée précharge pour cet écran (première peinture,
 * mesurée le 2026-10-08).
 */
const panelOf = (): string | null => (typeof location === 'object' ? new URLSearchParams(location.search).get(SECURITY_PANEL_PARAM) : null);

export default function SettingsScreen() {
  const panel = panelOf();
  if (panel === SECURITY_PANEL) {
    return (
      <Suspense fallback={null}>
        <SettingsSecurity />
      </Suspense>
    );
  }
  if (panel === E2EE_DEVICES_PANEL) {
    return (
      <Suspense fallback={null}>
        <SettingsE2eeDevices />
      </Suspense>
    );
  }
  if (panel === PACKS_PANEL) {
    return (
      <Suspense fallback={null}>
        <SettingsPacks />
      </Suspense>
    );
  }
  if (panel === LICENCES_PANEL) {
    return (
      <Suspense fallback={null}>
        <SettingsLicences />
      </Suspense>
    );
  }
  return <SettingsHome />;
}

function SettingsHome() {
  const language = currentInterfaceLanguage();

  /**
   * L'ENTRÉE de l'administration (#6432) — visible seulement pour qui y a
   * droit. Le droit vient du SERVEUR : `SessionUser` ne projette pas `role`.
   *
   * `retry: false` et aucune remontée d'erreur : un refus (403) ou une panne
   * laisse simplement la rangée absente. C'est le bon défaut — la rangée n'est
   * qu'un chemin de DÉCOUVERTE, la garde étant refaite par l'écran `/admin`
   * lui-même. Une erreur affichée ici apprendrait à un visiteur ordinaire
   * qu'il existe un espace qu'on lui refuse.
   */
  const droits = useQuery(adminIdentityQueryOptions(apiDeps));
  const peutAdministrer = canEnterAdmin(droits.data?.permissions ?? null);
  const online = useOnline();
  const devicePush = useDevicePushRow();
  const sessionUser = useStore(sessionStore, (state) => (state.session.status === 'authenticated' ? state.session.user : null));
  const enabled = apiDeps.source === 'fixtures' || sessionUser !== null;
  const query = useQuery({ ...appPreferencesQueryOptions(apiDeps), enabled }, appQueryClient);

  const [theme, setTheme] = useState<ThemePreference>(currentThemePreference);
  const [interfaceChoice, setInterfaceChoice] = useState<InterfaceLanguage | null>(interfaceLanguageChoice);
  const [notice, setNotice] = useState<string | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const deviceTranslation = useDeviceTranslationSetting();
  /* Lu AVANT que le crochet de focus n'oublie la demande : un réglage désigné qui vit sous le pli l'ouvre déplié. */
  const [annexRequested] = useState(() => annexUnfoldedFor(false, typeof location === 'object' ? settingRequestedIn(location.search) : null));
  useSettingFocusFromAddress();

  useEffect(() => {
    if (notice === null) return undefined;
    const handle = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(handle);
  }, [notice]);

  const view: PreferencesView =
    query.data !== undefined ? { kind: 'ready', preferences: query.data } : query.status === 'error' ? { kind: 'error' } : { kind: 'loading' };

  const chooseTheme = (preference: ThemePreference) => {
    setThemePreference(preference);
    setTheme(preference);
    if (!enabled) return;
    void performPreferenceEdit({ patch: { theme: THEME_MODE[preference] }, deps: actionDeps() }).then((outcome) => {
      if (outcome.status === 'refused') setNotice(translate(language, 'settings.theme.sync_error'));
    });
  };

  const toggle = (key: BooleanPreference, value: boolean) => {
    void performPreferenceEdit({ patch: togglePatch(key, value), deps: actionDeps() }).then((outcome) => {
      if (outcome.status !== 'saved') setNotice(translate(language, notices[outcome.status]));
    });
  };

  const chooseInterfaceLanguage = (choice: InterfaceLanguage | null) => {
    setInterfaceChoice(choice);
    const change = choice === null ? followBrowserInterfaceLanguage() : setInterfaceLanguage(choice);
    change.catch(() => {
      setInterfaceChoice(interfaceLanguageChoice());
      setNotice(translate(language, 'settings.save.error'));
    });
  };

  const reportOutcome = (outcome: { readonly status: keyof typeof notices | 'saved' }) => {
    if (outcome.status !== 'saved') setNotice(translate(language, notices[outcome.status]));
  };

  const logOut = async () => {
    setConfirming(false);
    setLoggingOut(true);
    await signOutOfThisDevice();
    navigate(href('login'), true);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden pt-safe">
      <SettingsHeaderBar language={language} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          {online ? null : <SettingsOfflineNotice language={language} />}
          <ProfileCard
            language={language}
            user={sessionUser === null ? null : { username: sessionUser.username, displayName: sessionUser.displayName ?? null, avatar: sessionUser.avatar ?? null }}
          />
          <SettingsStrata
            language={language}
            initiallyUnfolded={annexRequested}
            prepareAnnex={loadDeviceTranslationCatalog}
            blocks={{
              account: (
                <>
                  <AccountSection language={language} />
                  <PrivacySection language={language} view={view} disabled={!online} onToggle={toggle} onRetry={() => void query.refetch()} />
                  <PublisherPageSection language={language} enabled={enabled} online={online} onOutcome={reportOutcome} />
                </>
              ),
              notifications: (
                <>
                  <NotificationsSection
                    language={language}
                    device={devicePush}
                    view={view}
                    disabled={!online}
                    onToggle={toggle}
                    onRetry={() => void query.refetch()}
                  />
                  <CircleNotifySection language={language} enabled={enabled} online={online} onOutcome={reportOutcome} />
                </>
              ),
              appearance: (
                <AppearanceSection
                  language={language}
                  theme={theme}
                  onTheme={chooseTheme}
                  interfaceChoice={interfaceChoice}
                  onInterfaceLanguage={chooseInterfaceLanguage}
                  primaryLanguage={sessionUser?.systemLanguage ?? null}
                />
              ),
              voice: <VoiceSection language={language} enabled={sessionUser !== null && apiDeps.source !== 'fixtures'} online={online} onNotice={setNotice} />,
              media: <MediaSection language={language} />,
              interfaceFeatures: <InterfaceFeaturesSection language={language} deviceTranslation={deviceTranslation} showAdmin={peutAdministrer} />,
              dataStorage: <DataSection language={language} />,
              about: <AboutSection language={language} version={__APP_VERSION__} />,
              session: (
                <>
                  {sessionUser === null ? null : <SwitchAccountButton language={language} onPress={() => setSwitchingAccount(true)} />}
                  <LogoutButton language={language} busy={loggingOut} onPress={() => setConfirming(true)} />
                </>
              ),
              deleteAccount: <DeleteAccountButton language={language} />,
            }}
          />
        </SettingsContent>
      </main>
      {/* **UNE SEULE CONFIRMATION, PARTOUT** (revue-correction #6149, défaut
          majeur 2, issue #7858) — `LogoutConfirm` était la première des trois
          copies divergentes du dépôt, blanc sur `--color-danger` à 3,2:1 en
          sombre. `ConfirmDialog` porte le geste destructif en TEXTE rouge sur
          la carte (5,3:1 clair / 5,7:1 sombre), jamais du blanc sur un aplat
          rouge. */}
      {switchingAccount && sessionUser !== null ? (
        <AccountSwitcherSheet
          language={language}
          accounts={{ vault: accountVault, switcher: accountSwitcher }}
          activeUser={sessionUser}
          onClose={() => setSwitchingAccount(false)}
          onSwitched={() => navigate(href('list'), true)}
          onSignInRequired={(username) =>
            navigate(href('login', undefined, { methode: 'password', ...(username === null ? {} : { email: username }) }), true)
          }
        />
      ) : null}
      {confirming ? (
        <ConfirmDialog
          name="logout"
          title={translate(language, 'settings.logout.title')}
          body={translate(language, 'settings.logout.message')}
          cancelLabel={translate(language, 'common.cancel')}
          confirmLabel={translate(language, 'settings.logout.title')}
          tone="destructive"
          onConfirm={() => void logOut()}
          onCancel={() => setConfirming(false)}
        />
      ) : null}
      <p
        role="status"
        aria-live="polite"
        data-settings-notice
        className="pointer-events-none fixed inset-x-4 bottom-6 mx-auto max-w-sm rounded-chip px-4 py-2.5 text-center text-caption font-semibold empty:hidden"
        style={{ color: 'var(--color-ios-surface)', backgroundColor: 'var(--color-ios-ink)' }}
      >
        {notice ?? ''}
      </p>
    </div>
  );
}
