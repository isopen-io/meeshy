import { Fragment, lazy, Suspense, useEffect, useId, useRef, type ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import { SETTINGS_GLYPHS } from '@/components/glyphs-settings';
import { GroupedSection, RowIcon, SECTION_BRAND_INK, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import { InfoNoted } from '@/components/info-hint';
import type { AppPreferences, PreferencesPatch } from '@/lib/api/app-preferences';
import { translate } from '@/lib/i18n-catalog';
import { translateCircleNotify, type CircleNotifyCatalogKey } from '@/lib/i18n-circle-notify-catalog';
import { currentInterfaceLanguage, type InterfaceLanguage } from '@/lib/interface-language';
import type { DevicePushRow } from '@/lib/push/use-device-push';
import { E2EE_DEVICES_PANEL, PANEL_PARAM } from '@/lib/settings/panels';
import { Link } from '@/routes/route-table';
import type { EmailToggle } from '@/routes/settings-email-toggle';
import { loadE2eeDevicesPanel } from '@/routes/settings-panel-modules';
import { Chevron, IconOf, ROW_LINK, RowText, SECTION_ICON, SettingsRowsSkeleton, rowNote, type IconSpec, type RowNoteKeys, type SettingsKey } from '@/routes/settings-row-parts';
import { CallAddressRow } from '@/routes/settings-call-address';
import { CallTranscriptionConsentRow } from '@/routes/settings-call-transcription';
import { DoNotDisturbSection } from '@/routes/settings-do-not-disturb';
import { SettingsSwitch } from '@/routes/settings-switch';
import { impact, success } from '@/lib/view/haptics';
import { layerMotion, useLayerPresence } from '@/lib/view/layer-presence';

export type PreferencesView =
  | { readonly kind: 'ready'; readonly preferences: AppPreferences }
  | { readonly kind: 'loading' }
  | { readonly kind: 'error' };

export type BooleanPreference = Exclude<keyof AppPreferences, 'theme' | 'translationDisplay' | 'translationLanguage' | 'dndStartTime' | 'dndEndTime' | 'dndDays' | 'dndUtcOffsetMinutes'>;

type ToggleSpec = ({ readonly label: SettingsKey } | { readonly circleLabel: CircleNotifyCatalogKey }) & {
  readonly key: BooleanPreference;
  readonly caption?: SettingsKey;
  readonly note?: RowNoteKeys;
  readonly circleNote?: { readonly question: CircleNotifyCatalogKey; readonly text: CircleNotifyCatalogKey };
  readonly icon: IconSpec;
  readonly tint: string;
};


const labelOf = (language: InterfaceLanguage, spec: ToggleSpec): string =>
  'circleLabel' in spec ? translateCircleNotify(language, spec.circleLabel) : translate(language, spec.label);

function ToggleRow({
  language,
  spec,
  name,
  checked,
  disabled,
  onToggle,
}: {
  readonly language: InterfaceLanguage;
  readonly spec: ToggleSpec;
  readonly name?: string;
  readonly checked: boolean;
  readonly disabled: boolean;
  readonly onToggle: (key: BooleanPreference, value: boolean) => void;
}) {
  const captionId = useId();
  const noteId = useId();
  const label = name ?? labelOf(language, spec);
  const note =
    spec.circleNote === undefined
      ? rowNote(language, spec.note)
      : { label: translateCircleNotify(language, spec.circleNote.question), text: translateCircleNotify(language, spec.circleNote.text), glyph: SETTINGS_GLYPHS.info };
  const describedBy = [spec.caption === undefined ? undefined : captionId, note === undefined ? undefined : noteId].filter((id) => id !== undefined).join(' ');
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint={spec.tint}>
        <IconOf icon={spec.icon} size={15} />
      </RowIcon>
      <RowText label={label} {...(spec.caption === undefined ? {} : { caption: translate(language, spec.caption), captionId })} {...(note === undefined ? {} : { note, noteId })} />
      <SettingsSwitch name={label} checked={checked} disabled={disabled} describedBy={describedBy} setting={spec.key} onToggle={(value) => onToggle(spec.key, value)} />
    </div>
  );
}

function Toggles({
  language,
  view,
  specs,
  names = {},
  after = {},
  disabled,
  onToggle,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly view: PreferencesView;
  readonly specs: readonly ToggleSpec[];
  /** Le nom d'une bascule qui ne vit pas dans le catalogue d'interface. */
  readonly names?: Partial<Record<BooleanPreference, string>>;
  /** Une rangée posée juste après une bascule. */
  readonly after?: Partial<Record<BooleanPreference, ReactNode>>;
  readonly disabled: boolean;
  readonly onToggle: (key: BooleanPreference, value: boolean) => void;
  readonly onRetry: () => void;
}) {
  if (view.kind === 'loading') {
    return <SettingsRowsSkeleton count={specs.length} label={translate(language, 'settings.loading')} marker="data-settings-loading" />;
  }
  if (view.kind === 'error') {
    return (
      <div data-settings-error className="flex flex-wrap items-center gap-3 px-3.5 py-3">
        <span aria-hidden="true" style={{ color: 'var(--color-error)' }}>
          <Glyph name="warningCircle" size={18} />
        </span>
        <span className="min-w-0 flex-1 text-body font-medium" style={{ color: SECTION_INK }}>
          {translate(language, 'settings.error.title')}
        </span>
        <button
          type="button"
          data-settings-retry
          onClick={() => {
            impact('light');
            onRetry();
          }}
          className={`btn-press grid place-items-center rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
          style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
        >
          {translate(language, 'settings.retry')}
        </button>
      </div>
    );
  }
  return (
    <>
      {specs.map((spec) => {
        const name = names[spec.key];
        return (
          <Fragment key={spec.key}>
            <ToggleRow language={language} spec={spec} {...(name === undefined ? {} : { name })} checked={view.preferences[spec.key] ?? false} disabled={disabled} onToggle={onToggle} />
            {after[spec.key] ?? null}
          </Fragment>
        );
      })}
    </>
  );
}

const PRIVACY_TOGGLES = [
  {
    key: 'showOnlineStatus',
    label: 'settings.privacy.online_status',
    caption: 'settings.privacy.online_status.info',
    note: { question: 'settings.privacy.online_status.question', text: 'settings.privacy.online_status.more' },
    icon: { set: 'ecran', name: 'circle' },
    tint: 'var(--color-success)',
  },
  {
    key: 'notifyContactsOnReturn',
    label: 'settings.privacy.notify_contacts_on_return',
    caption: 'settings.privacy.notify_contacts_on_return.info',
    circleNote: { question: 'settings.privacy.notify_contacts_on_return.question', text: 'settings.privacy.notify_contacts_on_return.more' },
    icon: { set: 'socle', name: 'users' },
    tint: 'var(--color-success)',
  },
  {
    key: 'attachCityToPublications',
    label: 'settings.privacy.attach_city',
    note: { question: 'settings.privacy.attach_city.question', text: 'settings.privacy.attach_city.info' },
    icon: { set: 'ecran', name: 'globe' },
    tint: 'var(--color-ios-brand)',
  },
  { key: 'showLastSeen', label: 'settings.privacy.last_seen', icon: { set: 'socle', name: 'clock' }, tint: 'var(--ios-indigo-400)' },
  {
    key: 'showReadReceipts',
    label: 'settings.privacy.read_receipts',
    caption: 'settings.privacy.read_receipts.info',
    icon: { set: 'socle', name: 'checks' },
    tint: 'var(--color-ios-brand)',
  },
  { key: 'showTypingIndicator', label: 'settings.privacy.typing_indicator', icon: { set: 'ecran', name: 'keyboard' }, tint: 'var(--ios-indigo-300)' },
  {
    key: 'hideProfileFromSearch',
    label: 'settings.privacy.hide_from_search',
    caption: 'settings.privacy.hide_from_search.info',
    icon: { set: 'ecran', name: 'shieldCheck' },
    tint: 'var(--ios-indigo-500)',
  },
] as const satisfies readonly ToggleSpec[];

const PRIVACY_CALL_TOGGLES = [
  {
    key: 'acceptCallsFromNonContacts',
    label: 'settings.privacy.calls_non_contacts',
    caption: 'settings.privacy.calls_non_contacts.info',
    icon: { set: 'socle', name: 'phone' },
    tint: 'var(--color-error)',
  },
] as const satisfies readonly ToggleSpec[];

const PRIVACY_DATA_TOGGLES = [
  {
    key: 'allowAnalytics',
    circleLabel: 'settings.privacy.analytics',
    circleNote: { question: 'settings.privacy.analytics.question', text: 'settings.privacy.analytics.info' },
    icon: { set: 'ecran', name: 'chartBar' },
    tint: 'var(--ios-indigo-400)',
  },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_GENERAL_TOGGLES = [
  { key: 'pushEnabled', label: 'settings.section.notifications', icon: { set: 'ecran', name: 'bellRinging' }, tint: 'var(--color-error)' },
  { key: 'soundEnabled', label: 'settings.notif.sounds', icon: { set: 'ecran', name: 'speakerHigh' }, tint: 'var(--ios-indigo-300)' },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_MESSAGE_TOGGLES = [
  { key: 'newMessageEnabled', circleLabel: 'settings.notif.new_message', icon: { set: 'ecran', name: 'chatText' }, tint: 'var(--color-ios-brand)' },
  { key: 'callsEnabled', circleLabel: 'settings.notif.incoming_calls', icon: { set: 'socle', name: 'phone' }, tint: 'var(--color-success)' },
  { key: 'missedCallEnabled', circleLabel: 'settings.notif.missed_call', icon: { set: 'socle', name: 'phone' }, tint: 'var(--color-error)' },
  {
    key: 'bringEnabled',
    label: 'settings.notif.bring',
    caption: 'settings.notif.bring.info',
    circleNote: { question: 'settings.notif.bring.question', text: 'settings.notif.bring.more' },
    icon: { set: 'socle', name: 'phone' },
    tint: 'var(--color-error)',
  },
  { key: 'voicemailEnabled', label: 'settings.notif.voicemail', caption: 'settings.notif.voicemail.info', icon: { set: 'socle', name: 'phone' }, tint: 'var(--color-success)' },
  {
    key: 'togetherEnabled',
    label: 'settings.notif.together',
    caption: 'settings.notif.together.info',
    circleNote: { question: 'settings.notif.together.question', text: 'settings.notif.together.more' },
    icon: { set: 'socle', name: 'users' },
    tint: 'var(--color-ios-brand)',
  },
  {
    key: 'talkieEnabled',
    label: 'settings.notif.talkie',
    caption: 'settings.notif.talkie.info',
    circleNote: { question: 'settings.notif.talkie.question', text: 'settings.notif.talkie.more' },
    icon: { set: 'socle', name: 'microphone' },
    tint: 'var(--color-ios-brand)',
  },
  { key: 'systemEnabled', circleLabel: 'settings.notif.system', icon: { set: 'ecran', name: 'shieldCheck' }, tint: 'var(--ios-indigo-400)' },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_CONVERSATION_TOGGLES = [
  { key: 'conversationEnabled', circleLabel: 'settings.notif.conversation', icon: { set: 'ecran', name: 'chats' }, tint: 'var(--ios-indigo-300)' },
  { key: 'replyEnabled', circleLabel: 'settings.notif.reply', icon: { set: 'ecran', name: 'arrowBendUpLeft' }, tint: 'var(--color-ios-brand)' },
  { key: 'mentionEnabled', circleLabel: 'settings.notif.mention', icon: { set: 'ecran', name: 'at' }, tint: 'var(--color-warning)' },
  { key: 'reactionEnabled', circleLabel: 'settings.notif.reaction', icon: { set: 'socle', name: 'smiley' }, tint: 'var(--color-error)' },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_CONTACT_TOGGLES = [
  { key: 'contactRequestEnabled', circleLabel: 'settings.notif.contact_request', icon: { set: 'socle', name: 'userPlus' }, tint: 'var(--color-ios-brand)' },
  { key: 'contactActivityEnabled', label: 'settings.notif.contact_activity', caption: 'settings.notif.contact_activity.info', icon: { set: 'ecran', name: 'handPalm' }, tint: 'var(--color-ios-brand)' },
  { key: 'bloodProximityEnabled', label: 'settings.notif.blood_proximity', caption: 'settings.notif.blood_proximity.info', icon: { set: 'socle', name: 'users' }, tint: 'var(--color-error)' },
  { key: 'deviceBatteryEnabled', circleLabel: 'settings.notif.device_battery', icon: { set: 'ecran', name: 'batteryLow' }, tint: 'var(--color-success)' },
  { key: 'deviceUnreachableEnabled', circleLabel: 'settings.notif.device_unreachable', icon: { set: 'ecran', name: 'deviceMobileSlash' }, tint: 'var(--color-success)' },
  { key: 'groupInviteEnabled', circleLabel: 'settings.notif.group_invite', icon: { set: 'socle', name: 'users' }, tint: 'var(--ios-indigo-400)' },
  { key: 'memberJoinedEnabled', circleLabel: 'settings.notif.member_joined', icon: { set: 'ecran', name: 'signIn' }, tint: 'var(--color-success)' },
  { key: 'memberLeftEnabled', circleLabel: 'settings.notif.member_left', icon: { set: 'ecran', name: 'signOut' }, tint: 'var(--color-error)' },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_FEED_TOGGLES = [
  { key: 'postLikeEnabled', circleLabel: 'settings.notif.post_like', icon: { set: 'ecran', name: 'heart' }, tint: 'var(--color-error)' },
  { key: 'postCommentEnabled', circleLabel: 'settings.notif.post_comment', icon: { set: 'ecran', name: 'chatText' }, tint: 'var(--color-ios-brand)' },
  { key: 'postRepostEnabled', circleLabel: 'settings.notif.post_repost', icon: { set: 'ecran', name: 'arrowsClockwise' }, tint: 'var(--ios-indigo-400)' },
  { key: 'storyReactionEnabled', circleLabel: 'settings.notif.story_reaction', icon: { set: 'ecran', name: 'sparkle' }, tint: 'var(--color-warning)' },
  { key: 'commentReplyEnabled', circleLabel: 'settings.notif.comment_reply', icon: { set: 'ecran', name: 'arrowBendUpLeft' }, tint: 'var(--ios-indigo-500)' },
  { key: 'commentLikeEnabled', circleLabel: 'settings.notif.comment_like', icon: { set: 'ecran', name: 'thumbsUp' }, tint: 'var(--color-error)' },
  { key: 'friendContentEnabled', circleLabel: 'settings.notif.friend_content', icon: { set: 'socle', name: 'users' }, tint: 'var(--color-success)' },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_DISPLAY_TOGGLES = [
  { key: 'showPreview', circleLabel: 'settings.notif.preview', icon: { set: 'ecran', name: 'chatText' }, tint: 'var(--ios-indigo-400)' },
  { key: 'showSenderName', circleLabel: 'settings.notif.sender_name', icon: { set: 'socle', name: 'users' }, tint: 'var(--ios-indigo-300)' },
  { key: 'groupNotifications', circleLabel: 'settings.notif.group_by_conversation', icon: { set: 'ecran', name: 'chats' }, tint: 'var(--color-ios-brand)' },
] as const satisfies readonly ToggleSpec[];

type PreferenceSectionProps = {
  readonly language: InterfaceLanguage;
  readonly view: PreferencesView;
  readonly disabled: boolean;
  readonly onToggle: (key: BooleanPreference, value: boolean) => void;
  readonly onRetry: () => void;
};

const sectionTitle = (language: InterfaceLanguage, title: string): string => title.toLocaleUpperCase(language);

/** My Kernel (#21489) : sa rangée, ses phrases et son client arrivent avec elle, et seulement si le serveur le sert. */
const KernelEntryRow = lazy(() =>
  import('@/components/kernel/kernel-entry').then(async (module) => {
    await module.prepareKernelEntry(currentInterfaceLanguage());
    return module;
  }),
);

function E2eeDevicesLink({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <Link
      to="settings"
      search={{ [PANEL_PARAM]: E2EE_DEVICES_PANEL }}
      data-settings-privacy-e2ee-devices
      onPointerDown={() => void loadE2eeDevicesPanel()}
      {...ROW_LINK}
    >
      <RowIcon>
        <Glyph name="lock" size={15} />
      </RowIcon>
      <RowText label={translateCircleNotify(language, 'settings.privacy.e2ee_devices')} />
      <Chevron />
    </Link>
  );
}

export function PrivacySection({ language, view, disabled, onToggle, onRetry }: PreferenceSectionProps) {
  const toggles = { language, view, disabled, onToggle, onRetry };
  return (
    <>
      <GroupedSection
        id="settings-privacy"
        title={sectionTitle(language, translateCircleNotify(language, 'settings.privacy.visibility'))}
        icon={SECTION_ICON({ set: 'socle', name: 'lock' })}
      >
        <Toggles {...toggles} specs={PRIVACY_TOGGLES} />
      </GroupedSection>
      <GroupedSection id="settings-privacy-calls" title={sectionTitle(language, translateCircleNotify(language, 'settings.privacy.calls'))} icon={SECTION_ICON({ set: 'socle', name: 'phone' })}>
        {view.kind === 'error' ? null : <Toggles {...toggles} specs={PRIVACY_CALL_TOGGLES} />}
        <CallAddressRow language={language} />
        <CallTranscriptionConsentRow language={language} />
      </GroupedSection>
      <GroupedSection id="settings-privacy-encryption" title={sectionTitle(language, translateCircleNotify(language, 'settings.privacy.encryption'))} icon={SECTION_ICON({ set: 'ecran', name: 'shieldCheck' })}>
        <InfoNoted
          note={{ label: translateCircleNotify(language, 'settings.privacy.encryption.question'), text: translateCircleNotify(language, 'settings.privacy.encryption.note'), glyph: SETTINGS_GLYPHS.info }}
          className="px-3.5 pt-2.5"
        >
          <p data-settings-privacy-encryption-summary className="text-caption" style={{ color: SECTION_INK_2 }}>
            {translateCircleNotify(language, 'settings.privacy.encryption.summary')}
          </p>
        </InfoNoted>
        <E2eeDevicesLink language={language} />
        <Suspense fallback={null}>
          <KernelEntryRow />
        </Suspense>
      </GroupedSection>
      {view.kind === 'error' ? null : (
        <GroupedSection id="settings-privacy-data" title={sectionTitle(language, translateCircleNotify(language, 'settings.privacy.data'))} icon={SECTION_ICON({ set: 'ecran', name: 'chartBar' })}>
          <Toggles {...toggles} specs={PRIVACY_DATA_TOGGLES} />
        </GroupedSection>
      )}
    </>
  );
}

function DevicePushPresence({ language, device }: { readonly language: InterfaceLanguage; readonly device: DevicePushRow | null }) {
  const pending = device !== null && device.permission !== 'granted' ? device : null;
  const presence = useLayerPresence(pending);
  const asked = useRef(pending !== null);
  useEffect(() => {
    if (pending !== null) asked.current = true;
    else if (asked.current && device?.permission === 'granted') {
      asked.current = false;
      success();
    }
  }, [pending, device?.permission]);
  if (presence.value === null) return null;
  return <DevicePushRowView language={language} device={presence.value} leaving={presence.leaving} />;
}

function DevicePushRowView({ language, device, leaving }: { readonly language: InterfaceLanguage; readonly device: DevicePushRow; readonly leaving: boolean }) {
  const denied = device.permission === 'denied';
  const label = translate(language, denied ? 'settings.notif.device.blocked' : 'settings.notif.device.prompt');
  return (
    <div data-device-push={device.permission} className="flex items-center gap-3 px-3.5 py-2.5" {...layerMotion(leaving, { minHeight: 52 })}>
      <RowIcon tint={denied ? 'var(--color-error)' : 'var(--color-ios-brand)'}>
        <IconOf icon={{ set: 'ecran', name: 'bellRinging' }} size={15} />
      </RowIcon>
      <RowText label={label} />
      <button
        type="button"
        data-device-push-action
        onClick={() => {
          impact('light');
          (denied ? device.openSettings : device.enable)();
        }}
        className={`btn-press grid shrink-0 place-items-center rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
        style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
      >
        {translate(language, denied ? 'settings.notif.device.open_settings' : 'settings.notif.device.enable')}
      </button>
    </div>
  );
}

function EmailToggleRow({ language, email }: { readonly language: InterfaceLanguage; readonly email: EmailToggle }) {
  const label = translateCircleNotify(language, 'settings.notif.email');
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint="var(--ios-indigo-400)">
        <IconOf icon={{ set: 'socle', name: 'envelopeOpen' }} size={15} />
      </RowIcon>
      <RowText label={label} />
      <SettingsSwitch name={label} checked={email.checked} disabled={email.disabled} setting="emailEnabled" onToggle={email.onToggle} />
    </div>
  );
}

export function NotificationsSection({
  language,
  view,
  disabled,
  onToggle,
  onRetry,
  onEdit,
  device = null,
  email = null,
}: PreferenceSectionProps & { readonly onEdit?: (patch: PreferencesPatch) => void; readonly device?: DevicePushRow | null; readonly email?: EmailToggle | null }) {
  const toggles = { language, view, disabled, onToggle, onRetry };
  return (
    <>
      <GroupedSection
        id="settings-notifications"
        title={sectionTitle(language, translateCircleNotify(language, 'settings.notif.general'))}
        icon={SECTION_ICON({ set: 'socle', name: 'bell' })}
      >
        <DevicePushPresence language={language} device={device} />
        <Toggles
          {...toggles}
          specs={NOTIFICATION_GENERAL_TOGGLES}
          names={{ pushEnabled: translateCircleNotify(language, 'settings.notif.push') }}
          after={email === null ? {} : { pushEnabled: <EmailToggleRow language={language} email={email} /> }}
        />
      </GroupedSection>
      {view.kind === 'error' ? null : (
        <>
          <GroupedSection id="settings-notifications-messages" title={sectionTitle(language, translateCircleNotify(language, 'settings.notif.messages'))} icon={SECTION_ICON({ set: 'socle', name: 'phone' })}>
            <Toggles {...toggles} specs={NOTIFICATION_MESSAGE_TOGGLES} />
          </GroupedSection>
          <GroupedSection id="settings-notifications-conversations" title={sectionTitle(language, translateCircleNotify(language, 'settings.notif.conversations'))} icon={SECTION_ICON({ set: 'ecran', name: 'chats' })}>
            <Toggles {...toggles} specs={NOTIFICATION_CONVERSATION_TOGGLES} />
          </GroupedSection>
          <GroupedSection id="settings-notifications-contacts" title={sectionTitle(language, translateCircleNotify(language, 'settings.notif.contacts_groups'))} icon={SECTION_ICON({ set: 'socle', name: 'users' })}>
            <Toggles {...toggles} specs={NOTIFICATION_CONTACT_TOGGLES} />
          </GroupedSection>
          <GroupedSection id="settings-notifications-feed" title={sectionTitle(language, translateCircleNotify(language, 'settings.notif.feed'))} icon={SECTION_ICON({ set: 'ecran', name: 'heart' })}>
            <Toggles {...toggles} specs={NOTIFICATION_FEED_TOGGLES} />
          </GroupedSection>
          <GroupedSection id="settings-notifications-display" title={sectionTitle(language, translateCircleNotify(language, 'settings.notif.display'))} icon={SECTION_ICON({ set: 'socle', name: 'bell' })}>
            <Toggles {...toggles} specs={NOTIFICATION_DISPLAY_TOGGLES} />
          </GroupedSection>
          {view.kind === 'ready' && onEdit !== undefined ? <DoNotDisturbSection language={language} preferences={view.preferences} disabled={disabled} onEdit={onEdit} /> : null}
        </>
      )}
    </>
  );
}
