import { Fragment, useId, type ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import { GroupedSection, RowIcon, SECTION_BRAND_INK, SECTION_CARD_STYLE, SECTION_INK } from '@/components/grouped-section';
import type { AppPreferences } from '@/lib/api/app-preferences';
import { translate } from '@/lib/i18n-catalog';
import { translateCircleNotify } from '@/lib/i18n-circle-notify-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { DevicePushRow } from '@/lib/push/use-device-push';
import { Link } from '@/routes/route-table';
import { Chevron, IconOf, ROW_CLASS, ROW_STYLE, RowText, SECTION_ICON, rowNote, upper, type IconSpec, type RowNoteKeys, type SettingsKey } from '@/routes/settings-row-parts';
import { SettingsSwitch } from '@/routes/settings-switch';
import { impact } from '@/lib/view/haptics';

export type PreferencesView =
  | { readonly kind: 'ready'; readonly preferences: AppPreferences }
  | { readonly kind: 'loading' }
  | { readonly kind: 'error' };

/** `allowAnalytics` est LU (#10502), jamais basculé d'ici : le web n'a pas d'interrupteur « Analytique ». */
export type BooleanPreference = Exclude<keyof AppPreferences, 'theme' | 'allowAnalytics'>;

type ToggleSpec = {
  readonly key: BooleanPreference;
  readonly label: SettingsKey;
  readonly caption?: SettingsKey;
  readonly note?: RowNoteKeys;
  readonly icon: IconSpec;
  readonly tint: string;
};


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
  const label = name ?? translate(language, spec.label);
  const note = rowNote(language, spec.note);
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
    return (
      <div aria-busy="true" data-settings-loading className="grid">
        <span className="sr-only">{translate(language, 'settings.loading')}</span>
        {specs.map((spec) => (
          <span key={spec.key} aria-hidden="true" className="mx-3.5 my-2.5 block rounded-chip" style={{ height: 32, ...SECTION_CARD_STYLE }} />
        ))}
      </div>
    );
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
            <ToggleRow language={language} spec={spec} {...(name === undefined ? {} : { name })} checked={view.preferences[spec.key]} disabled={disabled} onToggle={onToggle} />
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
  {
    key: 'acceptCallsFromNonContacts',
    label: 'settings.privacy.calls_non_contacts',
    caption: 'settings.privacy.calls_non_contacts.info',
    icon: { set: 'socle', name: 'phone' },
    tint: 'var(--color-error)',
  },
  {
    key: 'notifyContactsOnReturn',
    label: 'settings.privacy.notify_contacts_on_return',
    caption: 'settings.privacy.notify_contacts_on_return.info',
    icon: { set: 'socle', name: 'users' },
    tint: 'var(--color-success)',
  },
  /* « Sauvegarder média » (#14641) — même place et même nom qu'iOS
     (`PrivacySettingsView.mediaSection`), synchronisé par `/me/preferences` :
     la porte de l'enregistrement des médias reçus dans la galerie. */
  { key: 'saveMediaToGallery', label: 'settings.privacy.save_media', icon: { set: 'socle', name: 'image' }, tint: 'var(--color-success)' },
] as const satisfies readonly ToggleSpec[];

const NOTIFICATION_TOGGLES = [
  { key: 'pushEnabled', label: 'settings.notifications.title', icon: { set: 'ecran', name: 'bellRinging' }, tint: 'var(--color-error)' },
  { key: 'soundEnabled', label: 'settings.notif.sounds', icon: { set: 'ecran', name: 'speakerHigh' }, tint: 'var(--ios-indigo-300)' },
  { key: 'contactActivityEnabled', label: 'settings.notif.contact_activity', caption: 'settings.notif.contact_activity.info', icon: { set: 'ecran', name: 'handPalm' }, tint: 'var(--color-ios-brand)' },
  /* « Un Sang tout près » (#20540) — la porte du push `blood_proximity`, rangée avec les cercles. */
  { key: 'bloodProximityEnabled', label: 'settings.notif.blood_proximity', caption: 'settings.notif.blood_proximity.info', icon: { set: 'socle', name: 'users' }, tint: 'var(--color-error)' },
  /* « Recevoir des Bring » (#16588) — l'interrupteur GLOBAL que la passerelle lit
     avant de faire sonner ; le blocage par personne reste sur la fiche d'un lien. */
  { key: 'bringEnabled', label: 'settings.notif.bring', caption: 'settings.notif.bring.info', icon: { set: 'socle', name: 'phone' }, tint: 'var(--color-error)' },
  /* « Recevoir les invitations « ensemble » » (#17990) — l'interrupteur GLOBAL que la passerelle
     lit avant d'inviter à regarder ou écouter ensemble ; la coupure par personne reste sur la fiche. */
  { key: 'togetherEnabled', label: 'settings.notif.together', caption: 'settings.notif.together.info', icon: { set: 'socle', name: 'users' }, tint: 'var(--color-ios-brand)' },
  /* « Recevoir le talkie » (#20700) — l'interrupteur GLOBAL que la passerelle lit avant
     d'ouvrir une prise de parole ; la coupure par personne reste sur la fiche. */
  { key: 'talkieEnabled', label: 'settings.notif.talkie', caption: 'settings.notif.talkie.info', icon: { set: 'socle', name: 'microphone' }, tint: 'var(--color-ios-brand)' },
  /* « Messagerie » (#21180) — la porte de la notification d'un message laissé après un appel manqué. */
  { key: 'voicemailEnabled', label: 'settings.notif.voicemail', caption: 'settings.notif.voicemail.info', icon: { set: 'socle', name: 'phone' }, tint: 'var(--color-success)' },
] as const satisfies readonly ToggleSpec[];

type PreferenceSectionProps = {
  readonly language: InterfaceLanguage;
  readonly view: PreferencesView;
  readonly disabled: boolean;
  readonly onToggle: (key: BooleanPreference, value: boolean) => void;
  readonly onRetry: () => void;
};

/* Les options FINES de confidentialité et de notification n'ont plus
   d'adresse depuis le décommissionnement du legacy (#6702) : leur rangée
   « Plus d'options » est MASQUÉE jusqu'à leur portage — jamais une rangée qui
   ne mène nulle part (loi 4). */
export function PrivacySection({ language, view, disabled, onToggle, onRetry, title }: PreferenceSectionProps & { readonly title?: string }) {
  return (
    <GroupedSection
      id="settings-privacy"
      title={title === undefined ? upper(language, 'settings.privacy.title') : title.toLocaleUpperCase(language)}
      icon={SECTION_ICON({ set: 'socle', name: 'lock' })}
    >
      <Toggles language={language} view={view} specs={PRIVACY_TOGGLES} disabled={disabled} onToggle={onToggle} onRetry={onRetry} />
    </GroupedSection>
  );
}

/**
 * LA PERMISSION DE L'APPAREIL (#7307) — la coque seule la porte. Refusée,
 * la bascule `pushEnabled` ne gouverne plus rien sur CET appareil : la rangée
 * le dit, et donne le seul chemin de retour qu'Android laisse.
 */
function DevicePushRowView({ language, device }: { readonly language: InterfaceLanguage; readonly device: DevicePushRow }) {
  const denied = device.permission === 'denied';
  const label = translate(language, denied ? 'settings.notif.device.blocked' : 'settings.notif.device.prompt');
  return (
    <div data-device-push={device.permission} className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon tint={denied ? 'var(--color-error)' : 'var(--color-ios-brand)'}>
        <IconOf icon={{ set: 'ecran', name: 'bellRinging' }} size={15} />
      </RowIcon>
      <RowText label={label} />
      <button
        type="button"
        data-device-push-action
        onClick={denied ? device.openSettings : device.enable}
        className={`grid shrink-0 place-items-center rounded-chip px-3 text-caption font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
        style={{ minHeight: 44, outlineColor: 'var(--color-ios-brand)' }}
      >
        {translate(language, denied ? 'settings.notif.device.open_settings' : 'settings.notif.device.enable')}
      </button>
    </div>
  );
}

export function NotificationsSection({
  language,
  view,
  disabled,
  onToggle,
  onRetry,
  device = null,
  title,
}: PreferenceSectionProps & { readonly device?: DevicePushRow | null; readonly title?: string }) {
  return (
    <GroupedSection
      id="settings-notifications"
      title={title === undefined ? upper(language, 'settings.section.notifications') : title.toLocaleUpperCase(language)}
      icon={SECTION_ICON({ set: 'socle', name: 'bell' })}
    >
      {device !== null && device.permission !== 'granted' ? <DevicePushRowView language={language} device={device} /> : null}
      <Toggles
        language={language}
        view={view}
        specs={NOTIFICATION_TOGGLES}
        names={{ pushEnabled: translateCircleNotify(language, 'settings.notif.push') }}
        after={{ pushEnabled: <EmailNotificationsRow language={language} /> }}
        disabled={disabled}
        onToggle={onToggle}
        onRetry={onRetry}
      />
    </GroupedSection>
  );
}

/* L'E-MAIL (#21807) — juste après Push, comme `NotificationSettingsView` : la
   rangée mène à la page des e-mails de Meeshy, qui lit l'état, fait le geste
   optimiste et dit le refus. */
function EmailNotificationsRow({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <Link to="settingsNotifications" data-settings-email className={ROW_CLASS} style={ROW_STYLE}>
      <RowIcon tint="var(--ios-indigo-400)">
        <IconOf icon={{ set: 'socle', name: 'envelopeOpen' }} size={15} />
      </RowIcon>
      <RowText label={translateCircleNotify(language, 'settings.notif.email')} />
      <Chevron />
    </Link>
  );
}
