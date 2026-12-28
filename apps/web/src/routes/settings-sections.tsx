import { useEffect, useId, useState, type ReactNode } from 'react';

import { getLanguageInfo } from '@meeshy/shared/utils/languages';

import { Avatar } from '@/components/avatar';
import { SettingsHeaderBar } from '@/routes/settings-header-bar';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { SETTINGS_GLYPHS, type SettingsGlyphName } from '@/components/glyphs-settings';
import { InfoHintScope, type InfoHint } from '@/components/info-hint';
import { MeeshySegmented } from '@/components/kit/meeshy-segmented';
import { MeeshySkeleton } from '@/components/kit/meeshy-skeleton';
import { GroupedSection, RowIcon, SECTION_BRAND_INK, SECTION_CARD_STYLE, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import type { DeviceTranslationSetting } from '@/lib/device-translation/use-device-translation-setting';
import { translate } from '@/lib/i18n-catalog';
import { translateDeviceTranslation } from '@/lib/i18n-device-translation-catalog';
import { isLicencesCatalogLoaded, loadLicencesCatalog, translateLicences } from '@/lib/i18n-licences-catalog';
import { SUPPORTED_INTERFACE_LANGUAGES } from '@/lib/inline-interface-language-bootstrap.js';
import { appInstitutionalHref } from '@/lib/institutional-href';
import type { InterfaceLanguage } from '@/lib/interface-language';
import type { ThemePreference } from '@/lib/scheme';
import { PROFILE_LANGUAGES_SECTION, SECTION_FOCUS_PARAM } from '@/lib/view/use-section-focus';
import { PROFILE_TAB_PARAM } from '@/lib/profile/tabs';
import { AGENT_PANEL, MEDIA_PANEL, NOTIFICATIONS_PANEL, PACKS_SEGMENT_PARAM, PACKS_SHOP_SEGMENT, PANEL_PARAM, PRIVACY_PANEL, VOICE_PANEL } from '@/lib/settings/panels';
import { isAgentCatalogLoaded, translateAgent } from '@/lib/i18n-agent-catalog';
import { isVoiceRightsCatalogLoaded, translateVoiceRights } from '@/lib/i18n-voice-rights-catalog';
import { initialsOf } from '@/lib/view/conversation';
import { Link } from '@/routes/route-table';
import { loadLicencesPanel, loadPacksPanel, loadSecurityPanel, loadVoletsPanel } from '@/routes/settings-panel-modules';
import { Chevron, IconOf, OfflineFade, ROW_LINK, RowText, SECTION_ICON, upper, type IconSpec, type SettingsKey } from '@/routes/settings-row-parts';
import { useDeviceTranslationCatalog } from '@/routes/settings-auto-translation';
import { SettingsSwitch } from '@/routes/settings-switch';
import { useMyRing } from '@/lib/profile-decor/my-ring';
import { impact } from '@/lib/view/haptics';

/**
 * **LES SECTIONS DES RÉGLAGES** (#5563) — miroir de `SettingsView.swift`. Leur
 * ORDRE est la loi des deux strates (`lib/settings/strata.ts`, #18593) : la vie
 * de Meeshy, puis les annexes sous un pli, puis la session et la suppression du
 * compte. Chaque section est un composant PUR
 * (primitives en props) : `routes/settings.test.tsx` les rend sans DOM ni
 * TanStack Query, et l'écran (`routes/settings.tsx`) ne fait que les composer.
 *
 * **Rien n'est offert qui n'ait un effet** (loi 4). Une bascule n'existe que si
 * la passerelle l'obéit (`lib/api/app-preferences.ts`). Ce que la v2.0 ne
 * porte pas encore menait au legacy ; il est décommissionné (#6702), et ces
 * rangées sont MASQUÉES jusqu'à leur portage — sécurité, options fines de
 * confidentialité et de notification, et deux rangées de la section
 * « Données » (médias #6723, messages #6724). La suppression de compte mène à
 * sa page de la v2 (`routes/account-deletion.tsx`, #6715) et l'export de
 * données à la sienne (`routes/data-export.tsx`, #6725) : aucun contrôle des
 * réglages ne vise plus une autre origine.
 *
 * **La confidentialité et les notifications sont des VOLETS** (#21807), comme
 * les feuilles d'iOS (`PrivacySettingsView`, `NotificationSettingsView`) :
 * huit bascules chacune, l'accueil n'en porte que la rangée.
 */

export { SETTINGS_HEADER_HEIGHT, SettingsHeaderBar } from '@/routes/settings-header-bar';

/** Le volet Sécurité des réglages (#6720) — `/settings?volet=securite`. */
export const SECURITY_PANEL_PARAM = 'volet';
export const SECURITY_PANEL = 'securite';
/** « Mes appareils chiffrés » (#13013), poussé depuis la Sécurité — `/settings?volet=appareils-chiffres`. */
export { E2EE_DEVICES_PANEL } from '@/lib/settings/panels';
/** Le volet des packs (#10149) — `/settings?volet=packs`, sans route neuve. */
export const PACKS_PANEL = 'packs';
/** Le volet des licences (#14628) — `/settings?volet=licences`, chargé à la demande. */
export const LICENCES_PANEL = 'licences';

export type SettingsUser = { readonly username: string; readonly displayName: string | null; readonly avatar: string | null };

export function ProfileCard({ language, user }: { readonly language: InterfaceLanguage; readonly user: SettingsUser | null }) {
  /* MON CONTOUR ÉQUIPÉ (#10946) — le même que sur mon profil. */
  const myRing = useMyRing();
  const title = translate(language, 'settings.my_profile');
  const name = user === null ? title : user.displayName ?? user.username;
  return (
    <Link
      to="profile"
      data-settings-profile
      aria-label={title}
      onClick={() => impact('light')}
      className="btn-press-fade flex items-center gap-3.5 rounded-card p-4 focus-visible:outline-2"
      style={{ ...SECTION_CARD_STYLE, minHeight: 72, outlineColor: 'var(--color-ios-brand)' }}
    >
      <Avatar initials={initialsOf(name)} color="var(--color-ios-brand)" size={48} {...(user?.avatar ? { src: user.avatar } : {})} {...(myRing === null ? {} : { ring: myRing })} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="truncate text-body font-semibold" style={{ color: SECTION_INK }}>
          {name}
        </span>
        {user === null ? null : <span className={`truncate text-caption font-medium ${SECTION_BRAND_INK}`}>{`@${user.username}`}</span>}
      </span>
      <Chevron />
    </Link>
  );
}

/* La SÉCURITÉ revient (#6720) — `?volet=securite` sur les réglages eux-mêmes,
   miroir de `SecurityView` poussé depuis `SettingsView` : l'écran des sessions
   se charge à la demande, et aucune route neuve n'entre dans la table du socle
   (première peinture). Elle ne vise plus aucune adresse legacy.

   La SUPPRESSION DE COMPTE mène à sa page de la v2 (`/account/deletion`,
   #6715) — même onglet, même origine, sans légende. Elle y ouvre la demande
   sous phrase et mot de passe, comme `DeleteAccountView.swift`. Hors
   production, la rangée n'est plus inerte : #6354 (D-67) la désactivait parce
   qu'elle visait la production réelle depuis staging ; une adresse RELATIVE
   mène chaque environnement à sa propre page. */
export function AccountSection({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <GroupedSection id="settings-account" title={upper(language, 'settings.section.account')} icon={SECTION_ICON({ set: 'ecran', name: 'userCircle' })}>
      <Link to="settings" search={{ [PANEL_PARAM]: PRIVACY_PANEL }} data-settings-privacy onPointerDown={() => void loadVoletsPanel()} {...ROW_LINK}>
        <RowIcon tint="var(--ios-indigo-500)">
          <IconOf icon={{ set: 'socle', name: 'lock' }} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.privacy.title')} />
        <Chevron />
      </Link>
      <Link to="settings" search={{ [SECURITY_PANEL_PARAM]: SECURITY_PANEL }} data-settings-security onPointerDown={() => void loadSecurityPanel()} {...ROW_LINK}>
        <RowIcon>
          <IconOf icon={{ set: 'ecran', name: 'shieldCheck' }} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.security.title')} />
        <Chevron />
      </Link>
      <Link to="discover" search={{ onglet: 'blocked' }} data-settings-blocked {...ROW_LINK}>
        <RowIcon tint="var(--color-error)">
          <IconOf icon={{ set: 'socle', name: 'prohibit' }} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'discover.tab.blocked')} />
        <Chevron />
      </Link>
    </GroupedSection>
  );
}

/* LA SUPPRESSION DU COMPTE (#18593, iso #18589) — seule, rouge, en DERNIER :
   elle a quitté « Compte », où elle voisinait l'usuel. Elle mène toujours à sa
   page de la v2 (#6715), dans le même onglet, à une adresse relative. */
export function DeleteAccountButton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <Link
      to="accountDeletion"
      data-settings-account-deletion
      onClick={() => impact('rigid')}
      className="btn-press flex w-full items-center justify-center gap-2 rounded-card px-4 text-body font-semibold focus-visible:outline-2"
      style={{
        minHeight: 52,
        color: 'var(--color-danger)',
        outlineColor: 'var(--color-danger)',
        backgroundColor: 'transparent',
        border: '1px solid color-mix(in srgb, var(--color-danger) 30%, transparent)',
      }}
    >
      <span aria-hidden="true">
        <IconOf icon={{ set: 'ecran', name: 'userMinus' }} size={18} />
      </span>
      {translate(language, 'settings.delete_account')}
    </Link>
  );
}

/* « DONNÉES ET STOCKAGE » (#18593, annexe) — l'EXPORT (#6725), à son adresse
   propre à la v2 (`/settings/data-export`). Le téléchargement automatique des
   médias a son bloc de vie (« Médias ») ; la traduction sur l'appareil vit dans
   « Fonctions de l'interface ». */
export function DataSection({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <GroupedSection id="settings-data" title={upper(language, 'settings.section.data_storage')} icon={SECTION_ICON({ set: 'ecran', name: 'export' })}>
      <Link to="dataExport" data-settings-export {...ROW_LINK}>
        <RowIcon tint="var(--color-warning)">
          <IconOf icon={{ set: 'ecran', name: 'export' }} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.export_data')} />
        <Chevron />
      </Link>
    </GroupedSection>
  );
}

/* « MÉDIAS » (#18593, vie) — UNE rangée, « Téléchargement auto », comme le
   bloc `.media` d'iOS (`SettingsLayout`) : les politiques et la galerie vivent
   dans leur volet (`?volet=medias`, #21807). */
export function MediaSection({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <GroupedSection id="settings-media" title={upper(language, 'settings.media')} icon={SECTION_ICON({ set: 'socle', name: 'image' })}>
      <Link to="settings" search={{ [PANEL_PARAM]: MEDIA_PANEL }} data-settings-media onPointerDown={() => void loadVoletsPanel()} {...ROW_LINK}>
        <RowIcon tint="var(--ios-indigo-400)">
          <IconOf icon={{ set: 'socle', name: 'downloadSimple' }} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.media_download')} />
        <Chevron />
      </Link>
    </GroupedSection>
  );
}

/* UNE BASCULE LOCALE À L'APPAREIL — la traduction sur l'appareil (#9898) : un réglage qui n'attend aucune passerelle,
   donc jamais grisé hors ligne. `disabled` ne sert qu'à poser une bascule dont
   l'état n'est pas encore lu. */
function LocalToggleRow({
  setting,
  name,
  caption,
  note,
  icon,
  tint,
  enabled,
  disabled = false,
  onToggle,
}: {
  readonly setting: string;
  readonly name: string;
  readonly caption: string;
  readonly note: InfoHint;
  readonly icon: IconSpec;
  readonly tint?: string;
  readonly enabled: boolean;
  readonly disabled?: boolean;
  readonly onToggle: (enabled: boolean) => void;
}) {
  const captionId = useId();
  const noteId = useId();
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <RowIcon {...(tint === undefined ? {} : { tint })}>
        <IconOf icon={icon} size={15} />
      </RowIcon>
      <RowText label={name} caption={caption} captionId={captionId} note={note} noteId={noteId} />
      <SettingsSwitch name={name} checked={enabled} disabled={disabled} describedBy={`${captionId} ${noteId}`} setting={setting} onToggle={onToggle} />
    </div>
  );
}

/* LA BOUTIQUE (#10149, #18593) — les stickers et les cadres du jeu, dans un
   volet des réglages (`?volet=packs`) chargé à la demande. Un pack DÉCORE : la
   rangée vit dans « Apparence », comme sur iOS ; « Mes packs » se montre au
   Profil. */
function ShopRow({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <Link to="settings" search={{ [SECURITY_PANEL_PARAM]: PACKS_PANEL, [PACKS_SEGMENT_PARAM]: PACKS_SHOP_SEGMENT }} data-settings-packs onPointerDown={() => void loadPacksPanel()} {...ROW_LINK}>
      <RowIcon tint="var(--ios-indigo-400)">
        <IconOf icon={{ set: 'ecran', name: 'sparkle' }} size={15} />
      </RowIcon>
      <RowText label={translate(language, 'settings.packs.shop')} />
      <Chevron />
    </Link>
  );
}

/* LA TRADUCTION SUR L'APPAREIL (#9898) — offerte partout : tout navigateur a un Worker, et le consentement est local.
   Ses libellés vivent hors du catalogue d'interface (`i18n-device-translation-catalog.ts`) : la rangée les attend. */
function DeviceTranslationRow({ language, toggle }: { readonly language: InterfaceLanguage; readonly toggle: DeviceTranslationSetting }) {
  if (!useDeviceTranslationCatalog(language)) return null;
  return (
    <LocalToggleRow
      setting="deviceTranslation"
      name={translateDeviceTranslation(language, 'settings.device_translation')}
      caption={translateDeviceTranslation(language, 'settings.device_translation.summary')}
      note={{
        label: translateDeviceTranslation(language, 'settings.device_translation.question'),
        text: translateDeviceTranslation(language, 'settings.device_translation.info'),
        glyph: SETTINGS_GLYPHS.info,
      }}
      icon={{ set: 'socle', name: 'translate' }}
      enabled={toggle.enabled}
      disabled={!toggle.ready}
      onToggle={toggle.onToggle}
    />
  );
}

/** « Réponses suggérées » (#22911) : l'état lu au cache du compte, et l'écriture optimiste qui le change. */
export type SuggestedRepliesSetting = {
  readonly enabled: boolean;
  /** Hors ligne : le réglage appartient au compte, il attend le réseau pour s'écrire. */
  readonly disabled: boolean;
  readonly onToggle: (enabled: boolean) => void;
};

/* LE BLOC « MESSAGES » (#22911, D4 #22886) — miroir du bloc `messages` de `SettingsLayout.swift` :
   UN réglage par surface, et celui des messages se trouve dans la vie de Meeshy, sans déplier le
   pli. Ses mots voyagent avec ceux de la traduction sur l'appareil (`i18n-device-translation-catalog.ts`),
   le catalogue d'interface étant à son plafond : tant qu'ils ne sont pas là, ou tant que les
   réglages du compte ne sont pas lus, le bloc ne laisse aucune trace (une bascule par défaut de
   lecture mentirait). Le nom suffit au repos ; le (i) dit en une ligne que rien ne quitte
   l'appareil. Synchronisée par le compte, la bascule est grisée hors ligne, comme toute bascule
   de la passerelle. */
export function MessagesSection({ language, suggestedReplies }: { readonly language: InterfaceLanguage; readonly suggestedReplies?: SuggestedRepliesSetting }) {
  const noteId = useId();
  const loaded = useDeviceTranslationCatalog(language);
  if (suggestedReplies === undefined || !loaded) return null;
  const name = translateDeviceTranslation(language, 'settings.suggested_replies');
  return (
    <GroupedSection
      id="settings-messages"
      title={translateDeviceTranslation(language, 'settings.section.messages').toLocaleUpperCase(language)}
      icon={SECTION_ICON({ set: 'ecran', name: 'chatText' })}
    >
      <div data-settings-suggested-replies className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
        <RowIcon tint="var(--ios-indigo-400)">
          <IconOf icon={{ set: 'ecran', name: 'chatText' }} size={15} />
        </RowIcon>
        <RowText
          label={name}
          note={{
            label: translateDeviceTranslation(language, 'settings.suggested_replies.question'),
            text: translateDeviceTranslation(language, 'settings.suggested_replies.info'),
            glyph: SETTINGS_GLYPHS.info,
          }}
          noteId={noteId}
        />
        <SettingsSwitch
          name={name}
          checked={suggestedReplies.enabled}
          disabled={suggestedReplies.disabled}
          describedBy={noteId}
          setting="suggestedRepliesEnabled"
          onToggle={suggestedReplies.onToggle}
        />
      </div>
    </GroupedSection>
  );
}

export { NotificationsSection, PrivacySection, type BooleanPreference, type PreferencesView } from '@/routes/settings-preference-sections';

/* LE BLOC « NOTIFICATIONS » DE L'ACCUEIL (#21807) — une rangée vers le volet,
   comme la rangée qui pousse `NotificationSettingsView` sur iOS. */
export function NotificationsEntrySection({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <GroupedSection id="settings-notifications-entry" title={upper(language, 'settings.section.notifications')} icon={SECTION_ICON({ set: 'socle', name: 'bell' })}>
      <Link to="settings" search={{ [PANEL_PARAM]: NOTIFICATIONS_PANEL }} data-settings-notifications onPointerDown={() => void loadVoletsPanel()} {...ROW_LINK}>
        <RowIcon tint="var(--color-error)">
          <IconOf icon={{ set: 'ecran', name: 'bellRinging' }} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.section.notifications')} />
        <Chevron />
      </Link>
    </GroupedSection>
  );
}

const THEME_CHOICES = [
  { preference: 'system', label: 'settings.theme.auto', glyph: 'circleHalf' },
  { preference: 'light', label: 'settings.theme.light', glyph: 'sun' },
  { preference: 'dark', label: 'settings.theme.dark', glyph: 'moon' },
] as const satisfies ReadonlyArray<{ readonly preference: ThemePreference; readonly label: SettingsKey; readonly glyph: SettingsGlyphName }>;

const endonym = (code: string): string => {
  const info = getLanguageInfo(code);
  return info.nativeName ?? info.name;
};

const interfaceChoiceOf = (value: string): InterfaceLanguage | null => SUPPORTED_INTERFACE_LANGUAGES.find((code) => code === value) ?? null;

export function AppearanceSection({
  language,
  theme,
  onTheme,
  interfaceChoice,
  onInterfaceLanguage,
  primaryLanguage,
  autoTranslation = null,
}: {
  readonly language: InterfaceLanguage;
  readonly theme: ThemePreference;
  readonly onTheme: (preference: ThemePreference) => void;
  readonly interfaceChoice: InterfaceLanguage | null;
  readonly onInterfaceLanguage: (choice: InterfaceLanguage | null) => void;
  readonly primaryLanguage: string | null;
  /** « Traduire automatiquement » (#26314), quand la personne a un compte. */
  readonly autoTranslation?: ReactNode;
}) {
  const themeLabel = translate(language, 'settings.theme');
  const current = THEME_CHOICES.find((choice) => choice.preference === theme) ?? THEME_CHOICES[0];
  const interfaceLabel = translate(language, 'settings.interface_language');
  return (
    <GroupedSection id="settings-appearance" title={upper(language, 'settings.section.appearance')} icon={SECTION_ICON({ set: 'ecran', name: 'paintBrush' })}>
      <div data-settings-theme-row className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5" style={{ minHeight: 52 }}>
        <RowIcon tint="var(--color-warning)">
          <GlyphSvg glyph={SETTINGS_GLYPHS[current.glyph]} size={15} />
        </RowIcon>
        <RowText label={themeLabel} />
        <MeeshySegmented
          label={themeLabel}
          value={theme}
          onChange={onTheme}
          tone="theme"
          className="ms-auto"
          options={THEME_CHOICES.map(({ preference, label, glyph }) => ({
            id: preference,
            title: translate(language, label),
            icon: <GlyphSvg glyph={SETTINGS_GLYPHS[glyph]} size={14} />,
            marker: { name: 'data-theme-choice', value: preference },
          }))}
        />
      </div>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3.5 py-2.5" style={{ minHeight: 52 }}>
        <RowIcon tint="var(--ios-indigo-600)">
          <GlyphSvg glyph={SETTINGS_GLYPHS.globe} size={15} />
        </RowIcon>
        <RowText label={interfaceLabel} />
        <select
          aria-label={interfaceLabel}
          data-interface-language
          data-setting="interfaceLanguage"
          value={interfaceChoice ?? ''}
          onChange={(event) => onInterfaceLanguage(interfaceChoiceOf(event.currentTarget.value))}
          className={`ms-auto rounded-chip px-3 text-input font-semibold focus-visible:outline-2 ${SECTION_BRAND_INK}`}
          style={{
            minHeight: 44,
            outlineColor: 'var(--color-ios-brand)',
            backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 14%, transparent)',
          }}
        >
          <option value="">{translate(language, 'settings.interface_language.automatic')}</option>
          {SUPPORTED_INTERFACE_LANGUAGES.map((code) => (
            <option key={code} value={code} lang={code}>
              {endonym(code)}
            </option>
          ))}
        </select>
      </div>
      <Link to="profile" search={{ [PROFILE_TAB_PARAM]: 'details', [SECTION_FOCUS_PARAM]: PROFILE_LANGUAGES_SECTION }} data-settings-content-languages {...ROW_LINK}>
        <RowIcon tint="var(--ios-indigo-400)">
          <Glyph name="translate" size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.content_languages')} caption={translate(language, 'settings.content_languages.info')} />
        {primaryLanguage === null ? null : (
          <span lang={primaryLanguage} className="shrink-0 text-caption font-medium" style={{ color: SECTION_INK_2 }}>
            {endonym(primaryLanguage)}
          </span>
        )}
        <Chevron />
      </Link>
      {autoTranslation}
      <ShopRow language={language} />
    </GroupedSection>
  );
}

/**
 * `showAdmin` — l'ENTRÉE de l'espace d'administration (#6432).
 *
 * Elle n'apparaît que pour qui y a droit, et le droit vient du SERVEUR
 * (`GET /me/permissions`, résolu par l'écran hôte) : `SessionUser` ne projette
 * pas `role`, donc rien ici ne peut le déduire.
 *
 * **Cacher la rangée n'est PAS la garde.** L'écran `/admin` refait la lecture
 * pour lui-même — on y entre aussi par un lien profond, et une porte gardée
 * seulement par l'absence de son bouton n'est pas gardée. Cette rangée ne fait
 * que la DÉCOUVERTE ; c'est la raison pour laquelle son absence, en cas
 * d'erreur réseau, ne coûte qu'un chemin d'accès et jamais une fuite.
 */
export function InterfaceFeaturesSection({
  language,
  deviceTranslation,
  showAdmin = false,
}: {
  readonly language: InterfaceLanguage;
  readonly deviceTranslation?: DeviceTranslationSetting;
  readonly showAdmin?: boolean;
}) {
  return (
    <GroupedSection
      id="settings-interface-features"
      title={upper(language, 'settings.section.interface_features')}
      icon={SECTION_ICON({ set: 'ecran', name: 'wrench' })}
    >
      {deviceTranslation === undefined ? null : <DeviceTranslationRow language={language} toggle={deviceTranslation} />}
      {/* LES RÉGLAGES DU JEU (#9481) — célébrations, « Jeu masqué », qui voit
          quoi, ligue publique : un réglage qu'on ouvre rarement. Ma Légende
          elle-même renseigne, elle vit au Profil (#18593). */}
      <Link to="progressionReglages" data-settings-game {...ROW_LINK}>
        <RowIcon tint="var(--ios-indigo-400)">
          <Glyph name="trophy" size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.tools.game')} />
        <Chevron />
      </Link>
      {showAdmin ? (
        <Link to="admin" data-settings-admin {...ROW_LINK}>
          <RowIcon tint="var(--color-ios-brand)">
            <Glyph name="key" size={15} />
          </RowIcon>
          <RowText label={translate(language, 'admin.title')} />
          <Chevron />
        </Link>
      ) : null}
    </GroupedSection>
  );
}

function DocumentRow({ href, label, glyph }: { readonly href: string; readonly label: string; readonly glyph: SettingsGlyphName }) {
  return (
    <a href={href} {...ROW_LINK}>
      <RowIcon tint="var(--ios-indigo-400)">
        <GlyphSvg glyph={SETTINGS_GLYPHS[glyph]} size={15} />
      </RowIcon>
      <RowText label={label} />
      <Chevron />
    </a>
  );
}

/* LES LICENCES (#14628) — l'AGPL-3.0 de libsignal demande que l'app dise sa
   licence et offre sa source : la ligne mène au volet `?volet=licences`. Son
   libellé vit dans le catalogue paresseux de l'écran (le catalogue d'interface
   est à son plafond) : la ligne paraît quand il est chargé. */
function LicencesRow({ language }: { readonly language: InterfaceLanguage }) {
  const [, setLoadedLanguage] = useState<InterfaceLanguage | null>(null);
  useEffect(() => {
    if (isLicencesCatalogLoaded(language)) return undefined;
    let live = true;
    loadLicencesCatalog(language).then(
      () => {
        if (live) setLoadedLanguage(language);
      },
      () => undefined,
    );
    return () => {
      live = false;
    };
  }, [language]);
  if (!isLicencesCatalogLoaded(language)) return null;
  return (
    <Link to="settings" search={{ [SECURITY_PANEL_PARAM]: LICENCES_PANEL }} data-settings-licences onPointerDown={() => void loadLicencesPanel()} {...ROW_LINK}>
      <RowIcon tint="var(--ios-indigo-400)">
        <GlyphSvg glyph={SETTINGS_GLYPHS.fileText} size={15} />
      </RowIcon>
      <RowText label={translateLicences(language, 'licences.row')} />
      <Chevron />
    </Link>
  );
}

export function AboutSection({ language, version }: { readonly language: InterfaceLanguage; readonly version: string }) {
  return (
    <GroupedSection id="settings-about" title={upper(language, 'settings.section.about')} icon={SECTION_ICON({ set: 'ecran', name: 'info' })}>
      <DocumentRow href={appInstitutionalHref('terms')} label={translate(language, 'settings.terms')} glyph="fileText" />
      <DocumentRow href={appInstitutionalHref('privacy')} label={translate(language, 'settings.privacy_policy')} glyph="handPalm" />
      <LicencesRow language={language} />
      <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
        <RowIcon tint="var(--color-warning)">
          <GlyphSvg glyph={SETTINGS_GLYPHS.sparkle} size={15} />
        </RowIcon>
        <RowText label={translate(language, 'settings.version')} />
        <span dir="ltr" data-settings-version className="shrink-0 text-caption font-medium" style={{ color: SECTION_INK_2 }}>
          {version}
        </span>
      </div>
    </GroupedSection>
  );
}

export function LogoutButton({ language, busy, onPress }: { readonly language: InterfaceLanguage; readonly busy: boolean; readonly onPress: () => void }) {
  return (
    <button
      type="button"
      data-settings-logout
      disabled={busy}
      aria-busy={busy}
      onClick={() => {
        impact('rigid');
        onPress();
      }}
      className="btn-press flex w-full items-center justify-center gap-2 rounded-card px-4 text-body font-semibold focus-visible:outline-2"
      style={{
        minHeight: 52,
        color: 'var(--color-danger)',
        outlineColor: 'var(--color-danger)',
        backgroundColor: 'color-mix(in srgb, var(--color-danger) 10%, transparent)',
        border: '1px solid color-mix(in srgb, var(--color-danger) 30%, transparent)',
        opacity: busy ? 0.7 : 1,
      }}
    >
      <span aria-hidden="true">
        <GlyphSvg glyph={SETTINGS_GLYPHS.signOut} size={18} />
      </span>
      {translate(language, busy ? 'settings.logout.inprogress' : 'settings.logout.title')}
    </button>
  );
}

export function SettingsOfflineNotice({ language, online }: { readonly language: InterfaceLanguage; readonly online: boolean }) {
  return (
    <OfflineFade online={online}>
      <div role="status" data-settings-offline className="flex items-start gap-3 rounded-card px-3.5 py-3" style={SECTION_CARD_STYLE}>
        <span aria-hidden="true" className="pt-0.5" style={{ color: 'var(--color-warning)' }}>
          <Glyph name="warningCircle" size={18} />
        </span>
        <span className="text-caption" style={{ color: SECTION_INK }}>
          {translate(language, 'settings.offline.body')}
        </span>
      </div>
    </OfflineFade>
  );
}

/**
 * Le contenu défilant, ses sections espacées comme `SettingsView`.
 *
 * IL COMMENCE SOUS L'EN-TÊTE (#10634) — comme `SettingsView` d'iOS
 * (`.padding(.top, MeeshySpacing.sm)`) et le profil : les disques flottants se
 * posent par-dessus, au lieu de laisser sous l'en-tête la hauteur vide de leur
 * couloir (122 px).
 */
export function SettingsContent({ children }: { readonly children: ReactNode }) {
  return (
    <InfoHintScope>
      <div className="mx-auto grid max-w-xl gap-6 pb-24 pt-2">
        {children}
      </div>
    </InfoHintScope>
  );
}

/**
 * LE VOLET QUI SE CHARGE (#21807) — un volet est chargé à la demande ; tant que
 * son morceau arrive, l'écran garde son en-tête et son retour, et dessine des
 * cartes squelettes du kit au lieu d'un écran vide.
 */
const panelTitle = (language: InterfaceLanguage, panel: string | null): string | undefined => {
  if (panel === NOTIFICATIONS_PANEL) return translate(language, 'settings.section.notifications');
  if (panel === PRIVACY_PANEL) return translate(language, 'settings.privacy.title');
  if (panel === VOICE_PANEL && isVoiceRightsCatalogLoaded(language)) return translateVoiceRights(language, 'voiceRights.title');
  if (panel === MEDIA_PANEL) return translate(language, 'settings.media');
  if (panel === AGENT_PANEL && isAgentCatalogLoaded(language)) return translateAgent(language, 'agent.title');
  return undefined;
};

export function SettingsPanelFallback({ language, panel = null }: { readonly language: InterfaceLanguage; readonly panel?: string | null }) {
  const title = panelTitle(language, panel);
  return (
    <div className="flex h-dvh flex-col overflow-hidden pt-safe" data-settings-panel-fallback aria-busy="true">
      <SettingsHeaderBar language={language} back="settings" {...(title === undefined ? {} : { title })} />
      <div className="mx-auto grid w-full max-w-xl gap-4 px-4 pt-2">
        <span className="sr-only">{translate(language, 'settings.loading')}</span>
        {[0, 1, 2].map((index) => (
          <MeeshySkeleton key={index} shape={{ kind: 'card', aspect: 3, radius: 20 }} />
        ))}
      </div>
    </div>
  );
}
