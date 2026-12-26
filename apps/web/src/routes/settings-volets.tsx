import { useMemo, useState } from 'react';

import { apiDeps } from '@/lib/api/deps';
import { LiveAnnouncement } from '@/components/live-announcement';
import { loadEmailNotifications, saveEmailNotifications } from '@/lib/api/email-notifications';
import { appQueryClient } from '@/lib/api/query-client';
import { loadAgentCatalog, translateAgent } from '@/lib/i18n-agent-catalog';
import { loadCircleNotifyCatalog } from '@/lib/i18n-circle-notify-catalog';
import { loadVoiceRightsCatalog, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { useDevicePushRow } from '@/lib/push/use-device-push';
import type { AnnouncementTone } from '@/lib/view/use-live-announcer';
import { useSettingFocusFromAddress } from '@/lib/view/use-setting-focus';
import { href, navigate } from '@/routes/route-table';
import { AgentSection } from '@/routes/settings-agent';
import { CircleNotifySection } from '@/routes/settings-circle-notify';
import { useEmailNotificationsToggle } from '@/routes/settings-email-toggle';
import { useSettingsPreferences } from '@/routes/settings-preferences';
import { SyncPillSection } from '@/routes/settings-sync-pill';
import { VoiceSection } from '@/routes/settings-voice';
import { MediaDownloadSection } from '@/routes/settings-media-download';
import { PublisherPageSection } from '@/routes/settings-publisher-page';
import { NotificationsSection, PrivacySection, SettingsContent, SettingsHeaderBar, SettingsOfflineNotice } from '@/routes/settings-sections';

/**
 * **LES VOLETS NOTIFICATIONS ET CONFIDENTIALITÉ** (#21807) — miroirs de
 * `NotificationSettingsView` et `PrivacySettingsView`, poussés depuis une
 * rangée de l'accueil (`?volet=notifications`, `?volet=confidentialite`) et
 * chargés à la demande avec le fragment de catalogue qui nomme Push et E-mail.
 * Un réglage désigné par `?reglage=` y reçoit le focus.
 */
export const prepareSettingsVolet = async (language: InterfaceLanguage): Promise<void> => {
  await Promise.all([loadCircleNotifyCatalog(language), loadVoiceRightsCatalog(language), loadAgentCatalog(language)]);
};

export function SettingsNotificationsVolet({ language }: { readonly language: InterfaceLanguage }) {
  const preferences = useSettingsPreferences(language);
  const device = useDevicePushRow();
  const email = useEmailNotificationsToggle({
    queryClient: appQueryClient,
    online: preferences.online,
    enabled: preferences.enabled,
    load: () => loadEmailNotifications(apiDeps),
    save: (enabled) => saveEmailNotifications(apiDeps, enabled),
    onRefused: () => preferences.reportOutcome({ status: 'refused' }),
  });
  useSettingFocusFromAddress();
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-settings-volet="notifications">
      <SettingsHeaderBar language={language} back="settings" title={translate(language, 'settings.section.notifications')} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          <SettingsOfflineNotice language={language} online={preferences.online} />
          <NotificationsSection
            language={language}
            device={device}
            email={preferences.enabled ? email : null}
            view={preferences.view}
            disabled={!preferences.online}
            onToggle={preferences.toggle}
            onEdit={preferences.edit}
            onRetry={preferences.refetch}
          />
          <CircleNotifySection language={language} enabled={preferences.enabled} online={preferences.online} onOutcome={preferences.reportOutcome} />
          <SyncPillSection language={language} />
        </SettingsContent>
      </main>
      <LiveAnnouncement text={preferences.notice ?? ''} tone="error" marker="settings" />
    </div>
  );
}

export function SettingsPrivacyVolet({ language }: { readonly language: InterfaceLanguage }) {
  const preferences = useSettingsPreferences(language);
  useSettingFocusFromAddress();
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-settings-volet="confidentialite">
      <SettingsHeaderBar language={language} back="settings" title={translate(language, 'settings.privacy.title')} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          <SettingsOfflineNotice language={language} online={preferences.online} />
          <PrivacySection language={language} view={preferences.view} disabled={!preferences.online} onToggle={preferences.toggle} onRetry={preferences.refetch} />
          <PublisherPageSection language={language} enabled={preferences.enabled} online={preferences.online} onOutcome={preferences.reportOutcome} />
        </SettingsContent>
      </main>
      <LiveAnnouncement text={preferences.notice ?? ''} tone="error" marker="settings" />
    </div>
  );
}

export function SettingsVoiceVolet({ language }: { readonly language: InterfaceLanguage }) {
  const preferences = useSettingsPreferences(language);
  useSettingFocusFromAddress();
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-settings-volet="voix">
      <SettingsHeaderBar language={language} back="settings" title={translateVoiceRights(language, 'voiceRights.title')} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          <SettingsOfflineNotice language={language} online={preferences.online} />
          <VoiceSection language={language} enabled={preferences.sessionUser !== null && apiDeps.source !== 'fixtures'} online={preferences.online} onNotice={preferences.setNotice} />
        </SettingsContent>
      </main>
      <LiveAnnouncement text={preferences.notice ?? ''} tone="error" marker="settings" />
    </div>
  );
}

const isOnline = (): boolean => navigator.onLine;

export function SettingsAgentVolet({ language }: { readonly language: InterfaceLanguage }) {
  const preferences = useSettingsPreferences(language);
  const { setNotice } = preferences;
  const [tone, setTone] = useState<AnnouncementTone>('error');
  const deps = useMemo(() => ({ transport: apiDeps.transport, queryClient: appQueryClient, isOnline }), []);
  useSettingFocusFromAddress();
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-settings-volet="agent">
      <SettingsHeaderBar language={language} back="settings" title={translateAgent(language, 'agent.title')} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          <SettingsOfflineNotice language={language} online={preferences.online} />
          <AgentSection
            language={language}
            enabled={preferences.sessionUser !== null && apiDeps.source !== 'fixtures'}
            online={preferences.online}
            deps={deps}
            onNotice={(text, spoken) => {
              setTone(spoken);
              setNotice(text);
            }}
            onOpenConversation={(conversation) => navigate(href('thread', { conversation }))}
          />
        </SettingsContent>
      </main>
      <LiveAnnouncement text={preferences.notice ?? ''} tone={tone} marker="settings" />
    </div>
  );
}

export function SettingsMediaVolet({ language }: { readonly language: InterfaceLanguage }) {
  const preferences = useSettingsPreferences(language);
  const { view } = preferences;
  useSettingFocusFromAddress();
  return (
    <div className="relative flex h-dvh flex-col overflow-hidden pt-safe" data-settings-volet="medias">
      <SettingsHeaderBar language={language} back="settings" title={translate(language, 'settings.media')} />
      <main id="contenu" className="flex-1 overflow-y-auto px-4 pb-safe">
        <SettingsContent>
          <SettingsOfflineNotice language={language} online={preferences.online} />
          <MediaDownloadSection
            language={language}
            gallery={
              preferences.enabled
                ? {
                    checked: view.kind === 'ready' && view.preferences.saveMediaToGallery,
                    disabled: !preferences.online || view.kind !== 'ready',
                    onToggle: (value) => preferences.toggle('saveMediaToGallery', value),
                  }
                : null
            }
          />
        </SettingsContent>
      </main>
      <LiveAnnouncement text={preferences.notice ?? ''} tone="error" marker="settings" />
    </div>
  );
}
