import { useMemo, useState, type ReactNode } from 'react';
import { entityBannerAvatarOverlap, entityBannerBox } from '@/lib/view/entity-banner';

import { returnToOrigin } from '@/lib/view/header-back';
export { MembershipLine } from './profile-membership-line';
import { DEFAULT_AUTHOR_ACCENT } from '@meeshy/shared/utils/conversation-colors';
import { getLanguageInfo } from '@meeshy/shared/utils/languages';

import { Avatar, MoodPeekTarget } from '@/components/avatar';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Field } from '@/components/field';
import { Glyph, GlyphSvg } from '@/components/glyph';
import type { GlyphName } from '@/components/glyphs';
import { PROFILE_GLYPHS, type ProfileGlyphName } from '@/components/glyphs-profile';
import { SETTINGS_GLYPHS, type SettingsGlyphName } from '@/components/glyphs-settings';
import { MeeshyGlassButtonFace } from '@/components/kit/meeshy-glass-button';
import { bannerPaint, ProfileBannerDesign, ProfileBannerFrame, useScheme } from '@/components/profile-banner-design';
import { ProfileImageButton, useProfileImageViewer } from '@/components/profile-image-viewer';
import {
  GroupedSection,
  RowIcon,
  SECTION_BRAND_INK,
  SECTION_CARD_STYLE,
  SECTION_INK,
  SECTION_INK_2,
} from '@/components/grouped-section';
import { attachmentSrc } from '@/lib/api/media-url';
import type { MaskedContact, MyProfile, MyStats, ProfileImageKind } from '@/lib/api/profile';
import { translate, type InterfaceCatalogKey } from '@/lib/i18n-catalog';
import { translateProfileDecor } from '@/lib/i18n-profile-decor-catalog';
import { NO_DESIGNS, type DecorDesigns } from '@/lib/profile-decor/use-decor-designs';
import { ProfileLivingBanner } from '@/components/profile-living-banner';
import { useHeroRing } from '@/lib/profile-decor/use-hero-ring';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { NAME_MIN_LENGTH } from '@/lib/identity-bounds';
import { draftIssues, type DraftIssue, type ProfileDraft } from '@/lib/view/profile-draft';
import { Link } from '@/routes/route-table';
import { MeeshyFigure, MeeshyFigureBand } from '@/components/kit/meeshy-figures';
import { MeeshyProgressRing } from '@/components/kit/meeshy-progress-ring';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { FLOATING_CORRIDOR_BOTTOM } from '@/lib/view/floating-corridor';

/**
 * **LES SECTIONS DU PROFIL** (#6289) — miroir de `ProfileView.swift`, section
 * pour section et dans son ordre : bannière et avatar, identité, contact,
 * langues du Prisme, statistiques et progression, demandes, membre depuis.
 *
 * Chaque section est un composant PUR (primitives en props, aucun magasin
 * global) : `routes/profile.test.tsx` les rend sans DOM ni TanStack Query, et
 * l'écran (`routes/profile.tsx`) ne fait que les composer.
 *
 * **Deux divergences assumées** (D-56) :
 *  - les langues se changent SANS passer par « Modifier » — choisir une langue
 *    dans la feuille l'enregistre (deux gestes, dimension 7). iOS demande
 *    d'ouvrir l'édition d'abord, puis d'enregistrer : quatre gestes pour ce
 *    que le produit tient pour son réglage le plus important ;
 *  - le bouton de la bannière se pose en HAUT à droite, pas en bas. Depuis
 *    #21919 la bannière commence SOUS le couloir 126 → 178 px des deux disques
 *    flottants (`PROFILE_TOP_RESERVE`) : ses trophées n'y passent plus dessous.
 *
 * Les textes à l'encre lisible (`BRAND_INK`) reprennent la classe de la cloche
 * (`routes/notifications.tsx`), mesurée AA dans les deux schémas — la même
 * chaîne, donc aucune règle CSS de plus avant le premier pixel.
 */

export const PROFILE_HEADER_HEIGHT = 64;

/** Au repos, la bannière et ses trophées commencent sous le couloir des disques flottants (`floating-corridor.ts`, #21919). */
export const PROFILE_TOP_RESERVE = FLOATING_CORRIDOR_BOTTOM - PROFILE_HEADER_HEIGHT;

const INK = SECTION_INK;
const INK_2 = SECTION_INK_2;
const BRAND_INK = SECTION_BRAND_INK;
const CARD_STYLE = SECTION_CARD_STYLE;
const FIELD_TINT = 'var(--color-ios-brand)';

type IconSpec = { readonly set: 'socle'; readonly name: GlyphName } | { readonly set: 'ecran'; readonly name: ProfileGlyphName };

function Icon({ spec, size }: { readonly spec: IconSpec; readonly size: number }) {
  return spec.set === 'socle' ? <Glyph name={spec.name} size={size} /> : <GlyphSvg glyph={PROFILE_GLYPHS[spec.name]} size={size} />;
}

function FieldIcon({ spec }: { readonly spec: IconSpec }) {
  return (
    <RowIcon>
      <Icon spec={spec} size={15} />
    </RowIcon>
  );
}

function Section({
  id,
  title,
  glyph,
  card = true,
  children,
}: {
  readonly id: string;
  readonly title: string;
  readonly glyph: ProfileGlyphName;
  readonly card?: boolean;
  readonly children: ReactNode;
}) {
  return (
    <GroupedSection id={id} title={title} icon={<GlyphSvg glyph={PROFILE_GLYPHS[glyph]} size={12} />} card={card}>
      {children}
    </GroupedSection>
  );
}

/** Ce qui s'ouvre depuis une rangée en lecture (#6326) : le verbe se voit, la rangée visée s'entend avec lui. */
type RowChange = { readonly text: string; readonly onOpen: () => void };

function InfoRow({ icon, label, change, children }: { readonly icon: IconSpec; readonly label: string; readonly change?: RowChange | undefined; readonly children: ReactNode }) {
  return (
    <div className="flex items-center gap-3 px-3.5 py-2.5" style={{ minHeight: 52 }}>
      <FieldIcon spec={icon} />
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-caption font-medium" style={{ color: INK_2 }}>
          {label}
        </span>
        {children}
      </div>
      {change === undefined ? null : (
        <button
          type="button"
          onClick={change.onOpen}
          aria-label={`${change.text} · ${label}`}
          aria-haspopup="dialog"
          className="btn-press grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2"
          style={{ color: 'var(--color-ios-brand)' }}
        >
          <GlyphSvg glyph={PROFILE_GLYPHS.pencilSimple} size={18} />
        </button>
      )}
    </div>
  );
}

function Value({ text, placeholder = '—' }: { readonly text: string | null; readonly placeholder?: string }) {
  return (
    <span className="break-words text-body font-medium" style={{ color: text === null ? INK_2 : INK }}>
      {text ?? placeholder}
    </span>
  );
}

export function ProfileHeaderBar({
  language,
  editing,
  saving,
  ready,
  onEdit,
  onCancel,
  onSave,
  saveBlocked = false,
}: {
  readonly language: InterfaceLanguage;
  readonly editing: boolean;
  readonly saving: boolean;
  /** Le profil SERVI est en cache (#6343) — sans lui aucun brouillon ne peut naître. */
  readonly ready: boolean;
  readonly onEdit: () => void;
  readonly onCancel: () => void;
  readonly onSave: () => void;
  /** Un nom du brouillon est trop court (#13825) : rien à enregistrer tant qu'il n'est pas corrigé. */
  readonly saveBlocked?: boolean;
}) {
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: PROFILE_HEADER_HEIGHT }}>
      {editing ? (
        <MeeshyButton kind="text" size={44} title={translate(language, 'profile.cancel')} onPress={onCancel} data={{ 'data-profile-cancel': '' }} />
      ) : (
        <Link
          to="list"
          replace
          onClick={returnToOrigin}
          aria-label={translate(language, 'common.back')}
          className={`${CHROME_ACTION_HIT_CLASS} focus-visible:outline-2 focus-visible:outline-offset-2`}
          style={{ color: 'var(--color-ios-brand)', outlineColor: 'var(--color-ios-brand)' }}
        >
          <ChromeActionDisc>
            <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
          </ChromeActionDisc>
        </Link>
      )}
      <h1 className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'profile.title')}
      </h1>
      {editing ? (
        <MeeshyButton
          kind="text"
          size={44}
          title={translate(language, 'profile.save')}
          onPress={onSave}
          isPending={saving}
          pendingLabel={translate(language, 'profile.saving')}
          disabled={saveBlocked}
          data={{ 'data-profile-save': '' }}
        />
      ) : (
        <MeeshyButton
          kind="text"
          size={44}
          title={translate(language, 'profile.edit')}
          onPress={onEdit}
          disabled={!ready}
          data={{ 'data-profile-edit': '' }}
        />
      )}
    </header>
  );
}

export type PendingImages = Partial<Readonly<Record<ProfileImageKind, string>>>;
/** La part montée de chaque image en vol ; `null` ou absente tant qu'elle se prépare (#26812). */
export type ImagesProgress = Partial<Readonly<Record<ProfileImageKind, number | null>>>;

function UploadVeil({
  language,
  kind,
  round,
  progress,
  onCancel,
}: {
  readonly language: InterfaceLanguage;
  readonly kind: ProfileImageKind;
  readonly round: boolean;
  readonly progress: number | null;
  readonly onCancel: (kind: ProfileImageKind) => void;
}) {
  return (
    <span
      data-profile-upload-veil={kind}
      className={`absolute inset-0 grid place-items-center [&>*]:[grid-area:1/1] ${round ? 'rounded-chip' : ''}`}
      style={{ backgroundColor: 'var(--color-scrim)', color: 'var(--color-on-media)' }}
    >
      <MeeshyProgressRing progress={progress} label={null} showsPercent={false} diameter={round ? 40 : 44} tint={{ solid: 'currentColor' }} />
      <button
        type="button"
        data-profile-cancel-upload={kind}
        aria-label={translate(language, 'profile.image.cancel')}
        onClick={() => onCancel(kind)}
        className="btn-press grid place-items-center rounded-chip focus-visible:outline-2"
        style={{ minWidth: 44, minHeight: 44, color: 'var(--color-on-media)', outlineColor: 'var(--color-on-media)' }}
      >
        <span className="grid place-items-center rounded-chip" style={{ width: 32, height: 32, backgroundColor: 'var(--color-scrim)' }}>
          <Glyph name="x" size={16} />
        </span>
      </button>
    </span>
  );
}

function PickButton({
  kind,
  label,
  glyph,
  onPick,
  style,
}: {
  readonly kind: ProfileImageKind;
  readonly label: string;
  readonly glyph: ProfileGlyphName;
  readonly onPick: (kind: ProfileImageKind) => void;
  readonly style: Readonly<Record<string, string | number>>;
}) {
  return (
    <button
      type="button"
      data-profile-pick={kind}
      aria-label={label}
      onClick={() => onPick(kind)}
      className="btn-press absolute grid place-items-center rounded-chip focus-visible:outline-2"
      style={{ minWidth: 44, minHeight: 44, outlineColor: 'var(--color-ios-brand)', ...style }}
    >
      <MeeshyGlassButtonFace
        glyph={<GlyphSvg glyph={PROFILE_GLYPHS[glyph]} size={16} />}
        kind="confirm"
        size={32}
        fill="color-mix(in srgb, var(--ios-indigo-700) 88%, var(--color-media-backdrop))"
        glyphTint="var(--color-ios-on-brand)"
      />
    </button>
  );
}

export function ProfileHero({
  language,
  profile,
  editing,
  pending,
  progress = {},
  onPick,
  onCancelUpload,
  game,
  mood,
  moodAuthorId,
  decor = NO_DESIGNS,
  accent = DECOR_ACCENT,
}: {
  readonly language: InterfaceLanguage;
  readonly profile: Pick<MyProfile, 'username' | 'displayName' | 'avatar' | 'banner'>;
  /** Le contour et la bannière de design équipés (#10632) : une bannière de design ne se peint qu'en l'absence de photo (#10933), le contour entoure l'avatar. */
  readonly decor?: DecorDesigns;
  /** La couleur d'accent du profil — la MÊME que celle que voient les autres (`authorAccentColor`), pour l'avatar sans photo et le dessin de la bannière (#10741). */
  readonly accent?: string;
  readonly editing: boolean;
  readonly pending: PendingImages;
  readonly progress?: ImagesProgress;
  readonly onPick: (kind: ProfileImageKind) => void;
  readonly onCancelUpload: (kind: ProfileImageKind) => void;
  /** Le niveau et le rang, posés sur la bannière (#10092). */
  readonly game?: ReactNode;
  /** Mon humeur du moment, telle que le corpus servi la porte (#10530) — et
   * QUI je suis, pour que la pastille se touche. Absente : aucune pastille. */
  readonly mood?: string | undefined;
  readonly moodAuthorId?: string | undefined;
}) {
  const name = profile.displayName ?? profile.username;
  const scheme = useScheme();
  /* Le film d'un cadre illustré déborde au-dessus sur la bannière, et le nom passe sous lui et sous ses badges. */
  const hero = useHeroRing(decor.ring, 90, 4);
  const banner = pending.banner ?? profile.banner;
  const paint = bannerPaint({ image: banner, design: decor.banner });
  const avatar = pending.avatar ?? profile.avatar;
  /* EN PLEIN ÉCRAN AU TOUCHER (#10092) — hors édition seulement : en édition,
     toucher l'image est le geste qui la REMPLACE. */
  const images = useMemo(() => ({ avatar: profile.avatar, banner: profile.banner }), [profile.avatar, profile.banner]);
  const { open, viewer } = useProfileImageViewer({ ownerId: profile.username, images });
  const viewable = (kind: ProfileImageKind): boolean => !editing && pending[kind] === undefined && profile[kind] !== null;
  /* MON HUMEUR (#10530) — en édition ou pendant un envoi, le coin de la photo
     porte le contrôle qui la REMPLACE : la pastille s'efface. */
  const shownMood = editing || pending.avatar !== undefined || mood === '' ? undefined : mood;
  const avatarImage = (
    <Avatar
      initials={initialsOf(name)}
      color={accent}
      size={90}
      name={name}
      {...(avatar === null ? {} : { src: avatar })}
      {...(shownMood === undefined ? {} : { mood: shownMood })}
      {...(decor.ring === null ? {} : { ring: decor.ring, ringOutset: true, ringRoom: hero.room })}
    />
  );
  return (
    <section data-profile-hero aria-label={name} className="grid justify-items-center">
      <div
        data-profile-banner
        className="relative w-full overflow-hidden rounded-card"
        style={entityBannerBox('card')}
        aria-busy={pending.banner === undefined ? undefined : true}
      >
        {paint.kind === 'design' ? (
          <ProfileBannerDesign design={paint.design} accent={accent} scheme={scheme} />
        ) : paint.kind === 'plain' ? (
          <ProfileLivingBanner accent={accent} scheme={scheme} />
        ) : (
          /* Une RÉFÉRENCE de média, jamais une adresse (#6388) — et l'aperçu
             local d'un téléversement en cours (`blob:`) traverse intact. */
          viewable('banner') ? (
            <ProfileImageButton kind="banner" onOpen={open} className="size-full">
              <img src={attachmentSrc(paint.image)} alt="" className="block size-full object-cover" />
            </ProfileImageButton>
          ) : (
            <img src={attachmentSrc(paint.image)} alt="" className="block size-full object-cover" />
          )
        )}
        <ProfileBannerFrame frame={decor.bannerFrame} />
        {editing ? null : game}
        {editing && pending.banner === undefined ? (
          <PickButton
            kind="banner"
            label={translate(language, 'profile.banner.edit')}
            glyph="camera"
            onPick={onPick}
            style={{ insetInlineEnd: 6, top: 6 }}
          />
        ) : null}
        {pending.banner === undefined ? null : <UploadVeil language={language} kind="banner" round={false} progress={progress.banner ?? null} onCancel={onCancelUpload} />}
      </div>
      <div className="relative" style={{ marginTop: -entityBannerAvatarOverlap(90) - hero.extra, marginBottom: hero.below }} aria-busy={pending.avatar === undefined ? undefined : true}>
        <span className="block rounded-chip" style={{ padding: 4, backgroundColor: 'var(--color-ios-surface)' }}>
          {viewable('avatar') ? (
            <ProfileImageButton kind="avatar" onOpen={open} className="rounded-chip">
              {avatarImage}
            </ProfileImageButton>
          ) : (
            avatarImage
          )}
        </span>
        {/* Sa cible est posée ICI, à côté du bouton de la photo : un bouton dans
            un bouton n'est pas du HTML valide. `inset` = le liseré de 4 px. */}
        {shownMood === undefined || moodAuthorId === undefined ? null : (
          <MoodPeekTarget authorId={moodAuthorId} emoji={shownMood} name={name} size={90} outerRadius={hero.outerRadius} inset={4 + hero.extra} />
        )}
        {editing && pending.avatar === undefined ? (
          <PickButton
            kind="avatar"
            label={translate(language, 'profile.avatar.edit')}
            glyph="pencilSimple"
            onPick={onPick}
            style={{ insetInlineEnd: -10, bottom: -10 }}
          />
        ) : null}
        {pending.avatar === undefined ? null : <UploadVeil language={language} kind="avatar" round progress={progress.avatar ?? null} onCancel={onCancelUpload} />}
      </div>
      <div className="grid max-w-full justify-items-center gap-0.5 pt-2 text-center">
        <p className="max-w-full break-words text-screen font-bold" style={{ color: INK }}>
          {name}
        </p>
        <p className={`text-body font-medium ${BRAND_INK}`}>{`@${profile.username}`}</p>
      </div>
      <p role="status" aria-live="polite" className="sr-only" data-profile-upload-status>
        {pending.avatar === undefined && pending.banner === undefined ? '' : translate(language, 'profile.image.uploading')}
      </p>
      {viewer}
    </section>
  );
}

type TextKey = 'firstName' | 'lastName' | 'displayName';

const TEXT_FIELDS = [
  { key: 'firstName', label: 'profile.first_name', autoComplete: 'given-name' },
  { key: 'lastName', label: 'profile.last_name', autoComplete: 'family-name' },
  { key: 'displayName', label: 'profile.display_name', autoComplete: 'nickname' },
] as const satisfies ReadonlyArray<{ readonly key: TextKey; readonly label: InterfaceCatalogKey; readonly autoComplete: string }>;

function issueText(language: InterfaceLanguage, issue: DraftIssue | undefined): string | undefined {
  if (issue === undefined) return undefined;
  return issue === 'emoji' ? translate(language, 'profile.name.noEmoji') : translate(language, 'signup.username.tooShort', { min: String(NAME_MIN_LENGTH) });
}

const rowChange = (language: InterfaceLanguage, onOpen: (() => void) | undefined): RowChange | undefined =>
  onOpen === undefined ? undefined : { text: translate(language, 'profile.edit'), onOpen };

export function IdentitySection({
  language,
  profile,
  editing,
  draft,
  onDraft,
  onChangeUsername,
}: {
  readonly language: InterfaceLanguage;
  readonly profile: MyProfile;
  readonly editing: boolean;
  readonly draft: ProfileDraft | null;
  readonly onDraft: (next: ProfileDraft) => void;
  readonly onChangeUsername?: (() => void) | undefined;
}) {
  const [focused, setFocused] = useState<keyof ProfileDraft | null>(null);
  const issues = draft === null ? {} : draftIssues(profile, draft);
  const username = (
    <InfoRow icon={{ set: 'ecran', name: 'at' }} label={translate(language, 'profile.username')} change={rowChange(language, onChangeUsername)}>
      <Value text={`@${profile.username}`} />
    </InfoRow>
  );

  if (editing && draft !== null) {
    return (
      <Section id="profile-identity" title={translate(language, 'profile.section.identity')} glyph="identificationCard">
        <div className="grid gap-3 p-3.5">
          {TEXT_FIELDS.map(({ key, label, autoComplete }) => (
            <Field
              key={key}
              id={`profile-${key}`}
              label={translate(language, label)}
              icon="user"
              tint={FIELD_TINT}
              focused={focused === key}
              error={issueText(language, issues[key])}
            >
              {({ id, describedBy }) => (
                <input
                  id={id}
                  aria-describedby={describedBy}
                  aria-invalid={issues[key] !== undefined}
                  value={draft[key]}
                  autoComplete={autoComplete}
                  onChange={(event) => onDraft({ ...draft, [key]: event.currentTarget.value })}
                  onFocus={() => setFocused(key)}
                  onBlur={() => setFocused(null)}
                  className="w-0 min-w-0 flex-1 bg-transparent text-body outline-none"
                  style={{ minHeight: 44, color: INK }}
                />
              )}
            </Field>
          ))}
          <Field
            id="profile-bio"
            label={translate(language, 'profile.bio')}
            glyph={PROFILE_GLYPHS.quotes}
            tint={FIELD_TINT}
            focused={focused === 'bio'}
          >
            {({ id, describedBy }) => (
              <textarea
                id={id}
                aria-describedby={describedBy}
                value={draft.bio}
                rows={3}
                maxLength={500}
                placeholder={translate(language, 'profile.bio.placeholder')}
                onChange={(event) => onDraft({ ...draft, bio: event.currentTarget.value })}
                onFocus={() => setFocused('bio')}
                onBlur={() => setFocused(null)}
                className="w-0 min-w-0 flex-1 resize-none bg-transparent py-3 text-body outline-none"
                style={{ color: INK }}
              />
            )}
          </Field>
        </div>
        {username}
      </Section>
    );
  }

  return (
    <Section id="profile-identity" title={translate(language, 'profile.section.identity')} glyph="identificationCard">
      <InfoRow icon={{ set: 'socle', name: 'user' }} label={translate(language, 'profile.first_name')}>
        <Value text={profile.firstName} />
      </InfoRow>
      <InfoRow icon={{ set: 'socle', name: 'user' }} label={translate(language, 'profile.last_name')}>
        <Value text={profile.lastName} />
      </InfoRow>
      {username}
      <InfoRow icon={{ set: 'ecran', name: 'identificationCard' }} label={translate(language, 'profile.display_name')}>
        <Value text={profile.displayName} />
      </InfoRow>
      <InfoRow icon={{ set: 'ecran', name: 'quotes' }} label={translate(language, 'profile.bio')}>
        <Value text={profile.bio === '' ? null : profile.bio} placeholder={translate(language, 'profile.bio.placeholder')} />
      </InfoRow>
    </Section>
  );
}

function VerificationBadge({ language, verified }: { readonly language: InterfaceLanguage; readonly verified: boolean }) {
  const tint = verified ? 'var(--color-success)' : 'var(--color-warning)';
  return (
    <span
      className="shrink-0 rounded-chip px-2 py-0.5 text-chip font-semibold"
      style={{ color: INK, backgroundColor: `color-mix(in srgb, ${tint} 22%, transparent)`, boxShadow: `inset 0 0 0 1px ${tint}` }}
    >
      {translate(language, verified ? 'profile.verified' : 'profile.not_verified')}
    </span>
  );
}

function ContactRow({
  language,
  icon,
  label,
  contact,
  onChange,
}: {
  readonly language: InterfaceLanguage;
  readonly icon: IconSpec;
  readonly label: string;
  readonly contact: MaskedContact | null;
  readonly onChange: (() => void) | undefined;
}) {
  return (
    <div className="flex items-center gap-3 pe-3.5">
      <div className="min-w-0 flex-1">
        <InfoRow icon={icon} label={label} change={rowChange(language, onChange)}>
          <span dir="ltr" className="truncate text-body font-medium" style={{ color: contact === null ? INK_2 : INK }}>
            {contact?.masked ?? '—'}
          </span>
        </InfoRow>
      </div>
      {contact === null ? null : <VerificationBadge language={language} verified={contact.verified} />}
    </div>
  );
}

export function ContactSection({
  language,
  email,
  phone,
  onChangeContact,
}: {
  readonly language: InterfaceLanguage;
  readonly email: MaskedContact | null;
  readonly phone: MaskedContact | null;
  readonly onChangeContact?: ((channel: 'email' | 'phone') => void) | undefined;
}) {
  return (
    <Section id="profile-contact" title={translate(language, 'profile.section.contact')} glyph="envelopeSimple">
      <ContactRow language={language} icon={{ set: 'ecran', name: 'envelopeSimple' }} label={translate(language, 'profile.email')} contact={email} onChange={onChangeContact && (() => onChangeContact('email'))} />
      <ContactRow language={language} icon={{ set: 'socle', name: 'phone' }} label={translate(language, 'profile.phone')} contact={phone} onChange={onChangeContact && (() => onChangeContact('phone'))} />
    </Section>
  );
}

export type PrismRank = 'systemLanguage' | 'regionalLanguage' | 'customDestinationLanguage';

export const PRISM_RANKS = [
  { rank: 'systemLanguage', title: 'profile.language.primary', clear: null },
  { rank: 'regionalLanguage', title: 'profile.language.regional', clear: 'profile.language.clear.regional' },
  { rank: 'customDestinationLanguage', title: 'profile.language.custom', clear: 'profile.language.clear.custom' },
] as const satisfies ReadonlyArray<{
  readonly rank: PrismRank;
  readonly title: InterfaceCatalogKey;
  readonly clear: InterfaceCatalogKey | null;
}>;

export function LanguagesSection({
  language,
  systemLanguage,
  regionalLanguage,
  customDestinationLanguage,
  disabled,
  onOpen,
  onClear,
}: {
  readonly language: InterfaceLanguage;
  readonly systemLanguage: string | null;
  readonly regionalLanguage: string | null;
  readonly customDestinationLanguage: string | null;
  readonly disabled: boolean;
  readonly onOpen: (rank: PrismRank) => void;
  readonly onClear: (rank: PrismRank) => void;
}) {
  const codes: Readonly<Record<PrismRank, string | null>> = { systemLanguage, regionalLanguage, customDestinationLanguage };
  return (
    <Section id="profile-languages" title={translate(language, 'profile.section.languages')} glyph="globe">
      <p data-profile-languages-intro className="px-3.5 pt-2.5 text-caption" style={{ color: INK_2 }}>
        {translate(language, 'profile.language.intro')}
      </p>
      <ol className="grid grid-cols-[minmax(0,1fr)]">
        {PRISM_RANKS.map(({ rank, title, clear }) => {
          const code = codes[rank];
          const info = code === null ? null : getLanguageInfo(code);
          return (
            <li key={rank} data-prism-rank={rank} className="flex items-center">
              <button
                type="button"
                disabled={disabled}
                onClick={() => onOpen(rank)}
                className="btn-press-fade flex min-w-0 flex-1 items-center gap-3 px-3.5 py-2.5 text-start focus-visible:outline-2"
                style={{ minHeight: 56, outlineColor: 'var(--color-ios-brand)', opacity: disabled ? 0.6 : 1 }}
              >
                <FieldIcon spec={{ set: 'ecran', name: 'globe' }} />
                <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                  <span className="break-words hyphens-auto text-body font-medium" style={{ color: INK }}>
                    {translate(language, title)}
                  </span>
                </span>
                {code === null || info === null ? (
                  <span className="shrink-0 text-caption font-medium" style={{ color: INK_2 }}>
                    {translate(language, rank === 'systemLanguage' ? 'profile.language.choose' : 'profile.language.none')}
                  </span>
                ) : (
                  <span className="flex shrink-0 items-center gap-1.5">
                    <span aria-hidden="true">{info.flag}</span>
                    <span lang={code} className="text-caption font-medium" style={{ color: INK_2 }}>
                      {info.nativeName ?? info.name}
                    </span>
                  </span>
                )}
                <span aria-hidden="true" style={{ color: INK_2 }}>
                  <GlyphSvg glyph={PROFILE_GLYPHS.caretRight} size={12} className="rtl:-scale-x-100" />
                </span>
              </button>
              {clear !== null && code !== null && !disabled ? (
                <button
                  type="button"
                  data-prism-clear={rank}
                  aria-label={translate(language, clear)}
                  onClick={() => onClear(rank)}
                  className="btn-press grid shrink-0 place-items-center focus-visible:outline-2"
                  style={{ minWidth: 44, minHeight: 44, color: INK_2, outlineColor: 'var(--color-ios-brand)' }}
                >
                  <Glyph name="x" size={14} />
                </button>
              ) : null}
            </li>
          );
        })}
      </ol>
    </Section>
  );
}

const STAT_CHIPS = [
  { key: 'totalMessages', label: 'profile.stats.messages' },
  { key: 'totalConversations', label: 'profile.stats.conversations' },
  { key: 'totalTranslations', label: 'profile.stats.translations' },
] as const satisfies ReadonlyArray<{ readonly key: keyof MyStats; readonly label: InterfaceCatalogKey }>;

/**
 * **« MON ACTIVITÉ »** (#18593, iso `ProfileActivityBand` #18590/#18591) — trois
 * nombres qui disent quelque chose de Meeshy : messages, conversations,
 * traductions. L'ancienneté se lit sous mon nom, les langues ont leur bloc, les
 * demandes vivent dans « Mes cercles ». Ma Légende ferme le bloc.
 */
export function ActivitySection({
  language,
  stats,
  loading = false,
  failed = false,
  retrying = false,
  online = true,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly stats: MyStats | null;
  readonly loading?: boolean;
  readonly failed?: boolean;
  readonly retrying?: boolean;
  readonly online?: boolean;
  readonly onRetry?: () => void;
}) {
  const waits = stats === null && !failed;
  return (
    <Section id="profile-activity" title={translate(language, 'profile.section.activity')} glyph="chartBar" card={false}>
      {stats === null && failed ? (
        <MeeshyStateBlock
          kind={online ? 'error' : 'offline'}
          size="compact"
          title={translate(language, 'profile.section.activity')}
          {...(onRetry === undefined ? {} : { primary: { title: translate(language, 'profile.retry'), isPending: retrying, perform: onRetry } })}
        />
      ) : (
        <div {...(waits ? { 'aria-busy': 'true', role: 'status', 'aria-label': translate(language, 'profile.stats.loading') } : {})}>
          <MeeshyFigureBand size="compact">
            {STAT_CHIPS.map(({ key, label }) => (
              <div key={key} data-stat={key} className="contents">
                <MeeshyFigure unit={translate(language, label)} isLoading={waits || loading} rolls={false} {...(stats === null ? {} : { value: String(stats[key]) })} />
              </div>
            ))}
          </MeeshyFigureBand>
        </div>
      )}
      <ProgressionEntry language={language} />
    </Section>
  );
}

const SAVED_CONTENT = [
  { to: 'starredMessages', label: 'settings.tools.starred', glyph: 'starFill', tint: 'var(--color-warning)' },
  { to: 'bookmarks', label: 'settings.tools.bookmarks', glyph: 'bookmarkFill', tint: 'var(--ios-indigo-400)' },
  { to: 'soundsMine', label: 'settings.tools.sounds', glyph: 'speakerHigh', tint: 'var(--ios-indigo-400)' },
] as const satisfies ReadonlyArray<{
  readonly to: 'starredMessages' | 'bookmarks' | 'soundsMine';
  readonly label: InterfaceCatalogKey;
  readonly glyph: SettingsGlyphName;
  readonly tint: string;
}>;

/**
 * **« MES CONTENUS »** (#18593, iso `ProfileSavedContentRows` #18590) — ce que
 * j'ai gardé. Ces portes ont quitté la section « Outils » des Réglages (qui
 * règlent) pour la fiche (qui montre ce qui est à moi), avec leurs libellés :
 * le même mot, partout.
 */
export function SavedContentSection({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <GroupedSection
      id="profile-saved-content"
      title={translate(language, 'profile.section.saved_content')}
      icon={<GlyphSvg glyph={SETTINGS_GLYPHS.bookmarkFill} size={12} />}
    >
      {SAVED_CONTENT.map(({ to, label, glyph, tint }) => (
        <Link key={to} to={to} data-profile-saved={to} className={ENTRY_PRESS_CLASS} style={{ minHeight: 52, outlineColor: 'var(--color-ios-brand)' }}>
          <RowIcon tint={tint}>
            <GlyphSvg glyph={SETTINGS_GLYPHS[glyph]} size={15} />
          </RowIcon>
          <span className="min-w-0 flex-1 text-body font-medium" style={{ color: INK }}>
            {translate(language, label)}
          </span>
          <span aria-hidden="true" style={{ color: INK_2 }}>
            <GlyphSvg glyph={PROFILE_GLYPHS.caretRight} size={12} className="rtl:-scale-x-100" />
          </span>
        </Link>
      ))}
    </GroupedSection>
  );
}

/** L'accent des bannières de design sur MON profil : l'indigo de la marque, la couleur que mon profil porte déjà. Source UNIQUE partagée (`@meeshy/shared`), jamais un littéral réécrit ici. */
export const DECOR_ACCENT = DEFAULT_AUTHOR_ACCENT;

const ENTRY_PRESS_CLASS = 'btn-press-fade flex items-center gap-3 px-3.5 focus-visible:outline-2';

export function ProgressionEntry({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <Link
      to="progression"
      data-profile-progression
      className={`${ENTRY_PRESS_CLASS} rounded-card py-2.5`}
      style={{ ...CARD_STYLE, minHeight: 56, outlineColor: 'var(--color-ios-brand)' }}
    >
      <FieldIcon spec={{ set: 'socle', name: 'trophy' }} />
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-body font-medium" style={{ color: INK }}>
          {translate(language, 'profile.progression.title')}
        </span>
        <span className="text-caption" style={{ color: INK_2 }}>
          {translate(language, 'profile.progression.subtitle')}
        </span>
      </span>
      <span aria-hidden="true" style={{ color: INK_2 }}>
        <GlyphSvg glyph={PROFILE_GLYPHS.caretRight} size={12} className="rtl:-scale-x-100" />
      </span>
    </Link>
  );
}

export type DecorEntrySide = 'banner' | 'bannerFrame' | 'avatarRing';

const DECOR_ENTRIES = [
  { side: 'banner', label: 'profileDecor.banner.entry', icon: { set: 'socle', name: 'image' } },
  { side: 'bannerFrame', label: 'profileDecor.frame.entry', icon: { set: 'ecran', name: 'frameCorners' } },
  { side: 'avatarRing', label: 'profileDecor.ring.entry', icon: { set: 'socle', name: 'user' } },
] as const satisfies readonly { readonly side: DecorEntrySide; readonly label: Parameters<typeof translateProfileDecor>[1]; readonly icon: IconSpec }[];

/**
 * **« BANNIÈRE », « CADRE » ET « CONTOUR »** (#10632, § 9 ; #10936) — trois entrées du profil qui
 * ouvrent la feuille de choix (`profile-decor-sheet.tsx`). Absentes quand le
 * serveur ne sert pas `profileDecor` (ancien serveur) : un contrôle sans effet
 * n'existe pas. Hors ligne, elles restent lisibles mais ne s'ouvrent pas —
 * jamais un choix qui ne partirait pas.
 */
export function DecorEntries({
  language,
  names,
  disabled,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  /** Ce qui est équipé, dit en une ligne par côté : le nom du choix, ou rien. */
  readonly names: Readonly<Record<DecorEntrySide, string | null>>;
  readonly disabled: boolean;
  readonly onOpen: (side: DecorEntrySide) => void;
}) {
  return (
    <div data-profile-decor-entries className="grid gap-2">
      {DECOR_ENTRIES.map(({ side, label, icon }) => (
        <button
          key={side}
          type="button"
          data-profile-decor-entry={side}
          disabled={disabled}
          onClick={() => onOpen(side)}
          className={`${ENTRY_PRESS_CLASS} rounded-card py-2.5 text-start disabled:opacity-45`}
          style={{ ...CARD_STYLE, minHeight: 56, outlineColor: 'var(--color-ios-brand)' }}
        >
          <FieldIcon spec={icon} />
          <span className="flex min-w-0 flex-1 flex-col gap-0.5">
            <span className="text-body font-medium" style={{ color: INK }}>
              {translateProfileDecor(language, label)}
            </span>
            <span className="truncate text-caption" style={{ color: INK_2 }}>
              {names[side] ?? translateProfileDecor(language, side === 'banner' ? 'profileDecor.photo' : 'profileDecor.none')}
            </span>
          </span>
          <span aria-hidden="true" style={{ color: INK_2 }}>
            <GlyphSvg glyph={PROFILE_GLYPHS.caretRight} size={12} className="rtl:-scale-x-100" />
          </span>
        </button>
      ))}
    </div>
  );
}

export function ProfileSectionsSkeleton({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div data-profile-skeleton aria-busy="true" aria-label={translate(language, 'profile.loading')} className="grid gap-6">
      {[0, 1].map((section) => (
        <div key={section} className="grid gap-2">
          <span className="block h-3 w-24 rounded-chip" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)' }} />
          <span className="block rounded-card" style={{ ...CARD_STYLE, height: section === 0 ? 212 : 104 }} />
        </div>
      ))}
    </div>
  );
}

export function ProfileHeroSkeleton() {
  return (
    <div aria-hidden="true" className="grid justify-items-center">
      <span className="block w-full rounded-card" style={{ ...CARD_STYLE, ...entityBannerBox('card') }} />
      <span className="block rounded-chip" style={{ marginTop: -entityBannerAvatarOverlap(90), width: 98, height: 98, backgroundColor: 'var(--color-ios-card)' }} />
      <span className="mt-3 block h-4 w-32 rounded-chip" style={{ backgroundColor: 'color-mix(in srgb, var(--color-ios-ink-3) 25%, transparent)' }} />
    </div>
  );
}

export function ProfileLoadError({ language, onRetry, retrying = false }: { readonly language: InterfaceLanguage; readonly onRetry: () => void; readonly retrying?: boolean }) {
  return (
    <div role="alert" className="grid justify-items-center gap-3 rounded-card px-6 py-8 text-center" style={CARD_STYLE}>
      <span style={{ color: 'var(--color-error)' }}>
        <Glyph name="warningCircle" size={28} />
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {translate(language, 'profile.error.title')}
      </p>
      <p className="text-caption" style={{ color: INK_2 }}>
        {translate(language, 'profile.error.body')}
      </p>
      <MeeshyButton
        kind="text"
        size={44}
        title={translate(language, 'profile.retry')}
        onPress={onRetry}
        isPending={retrying}
        pendingLabel={translate(language, 'profile.loading')}
        data={{ 'data-profile-retry': '' }}
      />
    </div>
  );
}

export function ProfileOfflineNotice({ language }: { readonly language: InterfaceLanguage }) {
  return (
    <div role="status" data-profile-offline className="flex items-start gap-3 rounded-card px-3.5 py-3" style={CARD_STYLE}>
      <span aria-hidden="true" className="pt-0.5" style={{ color: 'var(--color-warning)' }}>
        <Glyph name="warningCircle" size={18} />
      </span>
      <span className="grid gap-0.5">
        <span className="text-body font-semibold" style={{ color: INK }}>
          {translate(language, 'profile.offline.title')}
        </span>
        <span className="text-caption" style={{ color: INK_2 }}>
          {translate(language, 'profile.offline.body')}
        </span>
      </span>
    </div>
  );
}
