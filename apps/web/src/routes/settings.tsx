import { useQuery } from '@tanstack/react-query';
import { LiveAnnouncement } from '@/components/live-announcement';
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react';

import { adminIdentityQueryOptions } from '@/lib/api/admin';
import { canEnterAdmin } from '@/lib/admin/sections';
import { preferenceActionDeps } from '@/lib/api/app-preference-deps';
import { performPreferenceEdit } from '@/lib/api/app-preferences-actions';
import { accountSwitcher, accountVault, signOutOfThisDevice } from '@/lib/api/device-accounts';
import { apiDeps } from '@/lib/api/deps';
import { ConfirmDialog } from '@/components/confirm-dialog';
import { useDeviceTranslationSetting } from '@/lib/device-translation/use-device-translation-setting';
import { loadDeviceTranslationCatalog } from '@/lib/i18n-device-translation-catalog';
import { loadLicencesCatalog } from '@/lib/i18n-licences-catalog';
import { translate } from '@/lib/i18n-catalog';
import {
  currentInterfaceLanguage,
  followBrowserInterfaceLanguage,
  interfaceLanguageChoice,
  setInterfaceLanguage,
  type InterfaceLanguage,
} from '@/lib/interface-language';
import { AGENT_PANEL, MEDIA_PANEL, NOTIFICATIONS_PANEL, PRIVACY_PANEL, VOICE_PANEL, settingsPanelIn } from '@/lib/settings/panels';
import { annexUnfoldedFor } from '@/lib/settings/strata';
import { settingRequestedIn } from '@/lib/view/setting-focus';
import { requestSettingFocus, useSettingFocusFromAddress } from '@/lib/view/use-setting-focus';
import { noteThemeSynced, themeModeOf } from '@/lib/remote-theme-sync';
import { currentThemePreference, setThemePreference, subscribeThemePreference, type ThemePreference } from '@/lib/scheme';
import { href, navigate } from '@/routes/route-table';
import { AccountSwitcherSheet, SwitchAccountButton } from '@/routes/settings-accounts';
import { loadE2eeDevicesPanel, loadLicencesPanel, loadPacksPanel, loadSecurityPanel, loadVoletsPanel } from '@/routes/settings-panel-modules';
import { AutoTranslationRow } from '@/routes/settings-auto-translation';
import { useSettingsPreferences } from '@/routes/settings-preferences';
import { SettingsStrata } from '@/routes/settings-strata';
import { AgentEntrySection } from '@/routes/settings-agent-entry';
import { VoiceEntrySection } from '@/routes/settings-voice';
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
  MessagesSection,
  NotificationsEntrySection,
  PACKS_PANEL,
  SECURITY_PANEL,
  ProfileCard,
  SettingsHeaderBar,
  SettingsOfflineNotice,
  SettingsContent,
  SettingsPanelFallback,
} from '@/routes/settings-sections';
import { flushSync } from 'react-dom';
import { versionLabel } from '@/lib/brand';
import { crossfadeTheme } from '@/lib/view/theme-crossfade';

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
 * LES VOLETS (#6720, #13013, #10149, #14628, #21807) — chacun chargé à la
 * demande AVEC son catalogue : rien ne pèse sur l'accueil tant qu'on ne l'ouvre
 * pas. La rangée qui mène à un volet le précharge au `pointerdown`
 * (`settings-panel-modules.ts`) ; pendant l'arrivée du morceau, l'écran garde son
 * en-tête et dessine des squelettes (`SettingsPanelFallback`).
 */
const SettingsSecurity = lazy(() =>
  loadSecurityPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSecurityScreen(language);
    return { default: () => <module.SettingsSecurityScreen language={language} /> };
  }),
);

const SettingsE2eeDevices = lazy(() =>
  loadE2eeDevicesPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareE2eeDevicesScreen(language);
    return { default: () => <module.SettingsE2eeDevicesScreen language={language} /> };
  }),
);

const SettingsPacks = lazy(() =>
  loadPacksPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsPacks(language);
    return { default: () => <module.SettingsPacksScreen language={language} /> };
  }),
);

const SettingsLicences = lazy(() =>
  loadLicencesPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsLicences(language);
    return { default: () => <module.SettingsLicencesScreen language={language} /> };
  }),
);

const SettingsNotificationsVolet = lazy(() =>
  loadVoletsPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsVolet(language);
    return { default: () => <module.SettingsNotificationsVolet language={language} /> };
  }),
);

const SettingsPrivacyVolet = lazy(() =>
  loadVoletsPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsVolet(language);
    return { default: () => <module.SettingsPrivacyVolet language={language} /> };
  }),
);

const SettingsVoiceVolet = lazy(() =>
  loadVoletsPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsVolet(language);
    return { default: () => <module.SettingsVoiceVolet language={language} /> };
  }),
);

const SettingsAgentVolet = lazy(() =>
  loadVoletsPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsVolet(language);
    return { default: () => <module.SettingsAgentVolet language={language} /> };
  }),
);

const SettingsMediaVolet = lazy(() =>
  loadVoletsPanel().then(async (module) => {
    const language = currentInterfaceLanguage();
    await module.prepareSettingsVolet(language);
    return { default: () => <module.SettingsMediaVolet language={language} /> };
  }),
);

const PANELS: Readonly<Record<string, ComponentType>> = {
  [SECURITY_PANEL]: SettingsSecurity,
  [E2EE_DEVICES_PANEL]: SettingsE2eeDevices,
  [PACKS_PANEL]: SettingsPacks,
  [LICENCES_PANEL]: SettingsLicences,
  [NOTIFICATIONS_PANEL]: SettingsNotificationsVolet,
  [PRIVACY_PANEL]: SettingsPrivacyVolet,
  [VOICE_PANEL]: SettingsVoiceVolet,
  [MEDIA_PANEL]: SettingsMediaVolet,
  [AGENT_PANEL]: SettingsAgentVolet,
};


/**
 * Le volet demandé, lu sur l'adresse à chaque rendu — le routeur rend l'écran
 * à nouveau à chaque changement de requête (`router.tsx`, `<Screen key>` hors
 * mémo). Lu ici plutôt que par `useSearch` : l'import du routeur ajoutait son
 * chunk à la liste que l'entrée précharge pour cet écran (première peinture,
 * mesurée le 2026-10-08). Un réglage désigné (`?reglage=`) qui vit dans un
 * volet ouvre ce volet (`lib/settings/panels.ts`).
 */
const panelOf = (): string | null => (typeof location === 'object' ? settingsPanelIn(location.search) : null);

const prepareSettingsAnnex = (language: InterfaceLanguage) => Promise.all([loadDeviceTranslationCatalog(language), loadLicencesCatalog(language)]);

export default function SettingsScreen() {
  const panel = panelOf();
  const Panel = panel === null ? undefined : PANELS[panel];
  if (Panel === undefined) return <SettingsHome />;
  return (
    <Suspense fallback={<SettingsPanelFallback language={currentInterfaceLanguage()} panel={panel} />}>
      <Panel />
    </Suspense>
  );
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
  const { online, sessionUser, enabled, view, edit, toggle, notice, setNotice } = useSettingsPreferences(language);

  const [theme, setTheme] = useState<ThemePreference>(currentThemePreference);
  useEffect(() => subscribeThemePreference(setTheme), []);
  const [interfaceChoice, setInterfaceChoice] = useState<InterfaceLanguage | null>(interfaceLanguageChoice);
  const [confirming, setConfirming] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [switchingAccount, setSwitchingAccount] = useState(false);
  const deviceTranslation = useDeviceTranslationSetting();
  /* Lu AVANT que le crochet de focus n'oublie la demande : un réglage désigné qui vit sous le pli l'ouvre déplié. */
  const [annexRequested] = useState(() => annexUnfoldedFor(false, typeof location === 'object' ? settingRequestedIn(location.search) : null));
  useSettingFocusFromAddress();

  const chooseTheme = (preference: ThemePreference) => {
    crossfadeTheme(() => {
      setThemePreference(preference);
      flushSync(() => setTheme(preference));
    });
    if (!enabled) return;
    if (sessionUser !== null) noteThemeSynced(sessionUser.id, false);
    void performPreferenceEdit({ patch: { theme: themeModeOf(preference) }, deps: preferenceActionDeps() }).then((outcome) => {
      if (sessionUser !== null && outcome.status === 'saved') noteThemeSynced(sessionUser.id, true);
      if (outcome.status === 'refused') setNotice(translate(language, 'settings.theme.sync_error'));
    });
  };

  const chooseInterfaceLanguage = (choice: InterfaceLanguage | null) => {
    setInterfaceChoice(choice);
    requestSettingFocus('interfaceLanguage');
    const change = choice === null ? followBrowserInterfaceLanguage() : setInterfaceLanguage(choice);
    change.catch(() => {
      setInterfaceChoice(interfaceLanguageChoice());
      setNotice(translate(language, 'settings.save.error'));
    });
  };

  const logOut = async () => {
    setConfirming(false);
    setLoggingOut(true);
    await signOutOfThisDevice();
    navigate(href('login'), true);
  };

  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe">
      <SettingsHeaderBar language={language} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          <SettingsOfflineNotice language={language} online={online} />
          <ProfileCard
            language={language}
            user={sessionUser === null ? null : { username: sessionUser.username, displayName: sessionUser.displayName ?? null, avatar: sessionUser.avatar ?? null }}
          />
          <SettingsStrata
            language={language}
            initiallyUnfolded={annexRequested}
            prepareAnnex={prepareSettingsAnnex}
            blocks={{
              account: <AccountSection language={language} />,
              notifications: <NotificationsEntrySection language={language} />,
              agent: sessionUser !== null && apiDeps.source !== 'fixtures' ? <AgentEntrySection language={language} /> : null,
              appearance: (
                <AppearanceSection
                  language={language}
                  theme={theme}
                  onTheme={chooseTheme}
                  interfaceChoice={interfaceChoice}
                  onInterfaceLanguage={chooseInterfaceLanguage}
                  primaryLanguage={sessionUser?.systemLanguage ?? null}
                  autoTranslation={
                    view.kind === 'ready' ? <AutoTranslationRow language={language} display={view.preferences.translationDisplay} disabled={!online} onEdit={edit} /> : null
                  }
                />
              ),
              messages: (
                <MessagesSection
                  language={language}
                  {...(view.kind === 'ready'
                    ? {
                        suggestedReplies: {
                          enabled: view.preferences.suggestedRepliesEnabled,
                          disabled: !online,
                          onToggle: (value: boolean) => toggle('suggestedRepliesEnabled', value),
                        },
                      }
                    : {})}
                />
              ),
              voice: sessionUser !== null && apiDeps.source !== 'fixtures' ? <VoiceEntrySection language={language} /> : null,
              media: <MediaSection language={language} />,
              interfaceFeatures: <InterfaceFeaturesSection language={language} deviceTranslation={deviceTranslation} showAdmin={peutAdministrer} />,
              dataStorage: <DataSection language={language} />,
              about: <AboutSection language={language} version={versionLabel(__APP_VERSION__, __SHELL_BUILD_NUMBER__)} />,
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
      <LiveAnnouncement text={notice ?? ''} tone="error" marker="settings" />
    </div>
  );
}
