import type { FriendSuggestion } from '@meeshy/shared/types/friend-suggestions';
import { colorForName } from '@meeshy/shared/utils/conversation-colors';
import { memo, useId, useRef, useState, type ReactNode } from 'react';

import { Avatar } from '@/components/avatar';
import { CHROME_ACTION_HIT_CLASS, ChromeActionDisc } from '@/components/chrome-action';
import { Field } from '@/components/field';
import { FriendGlass, PersonMarks, personMarksSpoken } from '@/components/friend-glass';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { DISCOVER_GLYPHS, type DiscoverGlyphName } from '@/components/glyphs-discover';
import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';
import { personAccentOf } from '@/lib/discover/person-look';
import { personNameOf, type FriendsView, type Relationship } from '@/lib/discover/view';
import { translate } from '@/lib/i18n-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { shortRelativeTime } from '@/lib/relative-time';
import { initialsOf } from '@/lib/view/conversation';
import { useExitMotion } from '@/lib/view/exit-presence';
import { FLOATING_CORRIDOR_BOTTOM } from '@/lib/view/floating-corridor';
import { MeeshyGlassButton } from '@/components/kit/meeshy-glass-button';
import { MeeshyActionGrid, MeeshyLabeledAction } from '@/components/kit/meeshy-labeled-action';
import { MeeshyPersonRowSkeleton } from '@/components/kit/meeshy-person-row';
import { MeeshyStateBlock } from '@/components/kit/meeshy-state-block';
import { PopOn } from '@/components/toggle-pop';
import { MeeshySectionHeader } from '@/components/kit/meeshy-section-header';
import { Link } from '@/routes/route-table';
import { DiscoverMoreMenu } from '@/routes/discover-more-menu';
import { useRingDesign } from '@/lib/profile-decor/author-ring';

/**
 * **LES PIÈCES DE LA VUE AMIS** (#6363, #21317) — l'en-tête et son lien, les
 * tuiles « Mon réseau » (#21589), les sections, l'invitation, la recherche et son geste
 * (`ConnectionActionView`), les lignes de demandes, de suggestions et de
 * bloqués (confirmation).
 *
 * Chaque pièce est PURE (primitives en props, aucun magasin global) :
 * `routes/discover.test.tsx` les rend sans DOM ni TanStack Query.
 *
 * **Aucune pastille de présence.** Aucune pièce ne passe `presence` à l'avatar :
 * les personnes de ces listes sont, pour la plupart, des inconnus dont la
 * présence n'est jamais servie (loi `resolvePresenceVisibility`), et le port
 * la retire même d'un ami (D-62).
 *
 * **Suggestions et demandes sont des cartes de VERRE** (#21354, `FriendGlass`),
 * teintées par l'accent de la personne. Une suggestion montre ce que le contrat
 * sert (bannière, contour, pays, langues) ; une demande, ce que SA charge sert
 * — nom, photo, contour — et rien de plus.
 *
 * **Divergences d'encre assumées** (AA) : les capsules
 * sont à l'indigo 600, pas au 500 d'iOS (texte blanc à 4,47:1) ; le disque
 * « Accepter » est le vert ASSOMBRI (coche blanche sur le vert d'iOS à 2,5:1
 * en sombre).
 */

export const DISCOVER_HEADER_HEIGHT = 64;
/** Au repos, le contenu commence sous les disques flottants (`floating-corridor.ts`). */
export const DISCOVER_TOP_RESERVE = FLOATING_CORRIDOR_BOTTOM - DISCOVER_HEADER_HEIGHT;
export const PERSON_ROW_HEIGHT = 72;

/** La ligne qui sort de sa liste se replie (`ExitPresence` de l'hôte) : la prise à poser sur sa racine. */
function useRowExit(): (element: HTMLElement | null) => void {
  const ref = useRef<HTMLElement | null>(null);
  useExitMotion(ref);
  return (element) => {
    ref.current = element;
  };
}

/** La carte de verre d'une ligne : marge de liste, rayon de carte. */
const GLASS_ROW = 'mx-3 rounded-card';
/** La hauteur d'en-tête (bannière) d'une ligne de suggestion. */
export const SUGGESTION_ROW_BANNER_HEIGHT = 44;
const requestAccentOf = (person: PersonSummary | null, name: string): string => personAccentOf({ id: person?.id ?? '', name });

/** Ce que le contrat des suggestions sert pour dessiner la carte d'une personne. */
export type SuggestionLook = Pick<FriendSuggestion, 'languages' | 'countryCode' | 'bannerUrl' | 'accentColor' | 'profileDecor'>;

const INK = 'var(--color-ios-ink)';
/** Sur une carte de verre (`FriendGlass`), l'encre secondaire est celle que la carte arbitre ; ailleurs, celle du thème. */
const INK_2 = 'var(--friend-ink-2, var(--color-ios-ink-2))';
const BRAND = 'var(--color-ios-brand)';
const BRAND_FILL = 'var(--ios-indigo-600)';
const EDGE = '1px solid color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)';
const FIELD_FILL = 'color-mix(in srgb, var(--color-ios-ink-3) 14%, transparent)';
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';
/** Le verre rogne ce qui déborde : au bord d'une carte, l'anneau de focus se trace à l'intérieur. */
const INSET_FOCUS = 'focus-visible:outline-2 focus-visible:-outline-offset-2';

type Tone = 'success' | 'warning' | 'error';
const TONE_INK: Readonly<Record<Tone, string>> = {
  success: 'var(--color-success)',
  warning: 'var(--color-warning)',
  error: 'var(--color-error)',
};
/** 9 % et pas les 15 % d'iOS : au-delà, le vert « Contact » descend sous AA en clair sur son propre voile (mesuré 4,49:1 à 14 %). */
/** Sur une carte de verre, le voile se pose sur le ton de carte PLEIN (`--friend-capsule-base`) : l'encre d'état n'y dépend pas de la teinte passant dessous (mesuré 4,00:1 sinon, « En attente » en clair). */
const toneFill = (tone: Tone): string => `color-mix(in srgb, ${TONE_INK[tone]} 9%, var(--friend-capsule-base, transparent))`;

export function DiscoverGlyph({ name, size }: { readonly name: DiscoverGlyphName; readonly size: number }) {
  return <GlyphSvg glyph={DISCOVER_GLYPHS[name]} size={size} />;
}

const VIEW_TITLE = { friends: 'friends.title', blocked: 'discover.tab.blocked', circles: 'discover.tab.circles' } as const;

/**
 * **L'EN-TÊTE DE LA VUE AMIS** (#21317) — un retour, le titre, et ⋯ qui
 * range la liste qui n'est ni une section ni une tuile : « Bloqués »
 * (`DiscoverMoreMenu`, comme le menu de `FriendsPanelSheet`). « Cercles »
 * s'ouvre par sa tuile « Mon réseau » (#21589), à son adresse d'avant
 * (`?onglet=circles`). Depuis une liste à part ou « Mes amis » (`title`), le
 * retour ramène à la vue Amis.
 */
export function DiscoverHeader({ language, view = 'friends', title }: { readonly language: InterfaceLanguage; readonly view?: FriendsView; readonly title?: string }) {
  const nested = view !== 'friends' || title !== undefined;
  return (
    <header className="flex shrink-0 items-center gap-1 px-2" style={{ height: DISCOVER_HEADER_HEIGHT }}>
      <Link
        to={nested ? 'discover' : 'list'}
        aria-label={translate(language, nested ? 'friends.back' : 'pending.back')}
        data-discover-back
        className={`${CHROME_ACTION_HIT_CLASS} ${FOCUS}`}
        style={{ color: BRAND, outlineColor: BRAND }}
      >
        <ChromeActionDisc>
          <Glyph name="caretLeft" size={16} className="rtl:-scale-x-100" />
        </ChromeActionDisc>
      </Link>
      <h1 data-friends-title className="min-w-0 flex-1 truncate text-body font-semibold" style={{ color: INK }}>
        {title ?? translate(language, VIEW_TITLE[view])}
      </h1>
      {nested ? null : <DiscoverMoreMenu language={language} />}
    </header>
  );
}

/** Ce qu'une tuile « Mon réseau » ouvre : « Mes amis », ou « Mes cercles » à son adresse d'avant. */
export type FriendsNetworkDoor = 'friends' | 'circles';

const NETWORK_DOORS: readonly { readonly door: FriendsNetworkDoor; readonly title: 'friends.title' | 'discover.tab.circles'; readonly glyph: DiscoverGlyphName }[] = [
  { door: 'friends', title: 'friends.title', glyph: 'userCheck' },
  { door: 'circles', title: 'discover.tab.circles', glyph: 'circlesThree' },
];

/**
 * **LES TUILES « MON RÉSEAU »** (#21589) — miroir de `FriendsNetworkTiles`
 * (`apps/ios/Meeshy/Features/Contacts/FriendsPanelSheet.swift`), en tête de la
 * vue Amis : Amis ouvre « Mes amis », Cercles « Mes cercles ». Le web n'a pas
 * la tuile Carnet : aucun carnet d'adresses dans un navigateur (D-62). La grille
 * d'actions du kit (K02) : un seul arrêt de tabulation, les flèches passent
 * d'une tuile à l'autre, inversées en RTL. `heading` est déjà traduit par l'hôte.
 */
export function FriendsNetworkTiles({
  language,
  heading,
  onOpen,
}: {
  readonly language: InterfaceLanguage;
  readonly heading: string;
  readonly onOpen: (door: FriendsNetworkDoor) => void;
}) {
  return (
    <section data-friends-network className="grid gap-2 px-4">
      <MeeshySectionHeader title={heading} level={2} />
      <MeeshyActionGrid columns={{ fixed: NETWORK_DOORS.length }}>
        {NETWORK_DOORS.map(({ door, title, glyph }) => (
          <MeeshyLabeledAction
            key={door}
            title={translate(language, title)}
            glyph={<DiscoverGlyph name={glyph} size={24} />}
            tint={BRAND}
            onPress={() => onOpen(door)}
          />
        ))}
      </MeeshyActionGrid>
    </section>
  );
}

/** Le titre d'une section de la vue Amis — « À répondre », « Suggestions », « En attente » — l'en-tête du kit, compté comme `FriendsSectionList` (iOS) ; les suggestions ne comptent pas. */
export function FriendsSection({
  name,
  title,
  count,
  children,
}: {
  readonly name: 'received' | 'suggestions' | 'sent';
  readonly title: string;
  readonly count?: number | undefined;
  readonly children: ReactNode;
}) {
  const id = `friends-section-${name}`;
  const rowRef = useRowExit();
  return (
    <section ref={rowRef} data-friends-section={name} aria-labelledby={id} className="flex flex-col" style={{ scrollMarginTop: 8 }}>
      <div id={id} tabIndex={-1} data-friends-section-heading className="px-4 pt-4 pb-1 outline-none">
        <MeeshySectionHeader title={title} count={count} level={2} />
      </div>
      {children}
    </section>
  );
}

export function PersonAvatar({ person, name, color, openProfile = true }: { readonly person: PersonSummary | null; readonly name: string; readonly color?: string; readonly openProfile?: boolean }) {
  const avatar = person?.avatar ?? null;
  /* L'AVATAR OUVRE LE PROFIL (#6396) — le critère de fin nommait précisément
     ces lignes : « les lignes de la découverte, des demandes et des bloqués
     l'ouvrent ». Les quatre listes de cet écran passent par ici. */
  const handle = openProfile && person?.username !== undefined && person.username !== '' ? person.username : undefined;
  /* SON CONTOUR ÉQUIPÉ (#10946) — servi avec la personne (#10945) : découverte, demandes d'ami, bloqués. */
  const ring = useRingDesign(person?.ring ?? null);
  return (
    <Avatar
      initials={initialsOf(name)}
      color={color ?? colorForName(name)}
      size={44}
      name={name}
      {...(avatar === null ? {} : { src: avatar })}
      {...(handle === undefined ? {} : { profileUsername: handle })}
      {...(ring === null ? {} : { ring })}
    />
  );
}

export function PersonText({
  person,
  name,
  className,
  hideHandle = false,
  children,
}: {
  readonly person: PersonSummary | null;
  readonly name: string;
  readonly className?: string;
  readonly hideHandle?: boolean;
  readonly children?: ReactNode;
}) {
  return (
    <span className={className === undefined ? 'grid min-w-0 flex-1 gap-0.5' : `grid min-w-0 flex-1 gap-0.5 ${className}`}>
      <span data-person-name className="truncate text-body font-semibold" style={{ color: INK }}>
        {name}
      </span>
      {hideHandle || person === null || person.username === '' ? null : (
        <span data-person-handle className="truncate text-caption font-medium" style={{ color: INK_2 }}>
          @{person.username}
        </span>
      )}
      {children}
    </span>
  );
}

/**
 * **TOUTE L'IDENTITÉ OUVRE LE PROFIL** (#21983) — miroir de `FriendSuggestionRow`
 * et `DiscoverTab` (iOS) : avatar, nom et ligne secondaire sont UN bouton. L'avatar
 * n'y est plus un lien à lui seul (un seul arrêt de tabulation), et les gestes de
 * la ligne restent hors du bouton — jamais un bouton dans un bouton.
 */
export function PersonIdentity({
  person,
  name,
  secondary,
  marks = [],
  onOpenProfile,
  className,
  children,
}: {
  readonly person: PersonSummary;
  readonly name: string;
  readonly secondary: string | null;
  readonly marks?: readonly string[];
  readonly onOpenProfile: (username: string) => void;
  readonly className?: string;
  readonly children: ReactNode;
}) {
  const label = [name, secondary ?? (person.username === '' ? null : `@${person.username}`), ...marks].filter((part): part is string => part !== null).join(', ');
  return (
    <button
      type="button"
      data-person-open
      aria-label={label}
      disabled={person.username === ''}
      onClick={() => onOpenProfile(person.username)}
      className={`btn-press flex min-w-0 flex-1 rounded-tile text-start ${INSET_FOCUS}${className === undefined ? '' : ` ${className}`}`}
      style={{ minHeight: 44, outlineColor: BRAND }}
    >
      {children}
    </button>
  );
}

function StatusCapsule({ tone, text, glyph, data }: { readonly tone: Tone; readonly text: string; readonly glyph?: ReactNode; readonly data: string }) {
  return (
    <span
      data-connection={data}
      className="flex h-[30px] shrink-0 items-center gap-1 rounded-chip px-2.5 text-caption font-semibold"
      style={{ color: TONE_INK[tone], backgroundColor: toneFill(tone) }}
    >
      {glyph === undefined ? null : <span aria-hidden="true">{glyph}</span>}
      {text}
    </span>
  );
}

/** Refuser puis accepter — les deux disques de 44 de `RequestsTab.receivedRow`. */
export function RespondButtons({
  language,
  name,
  onAccept,
  onReject,
}: {
  readonly language: InterfaceLanguage;
  readonly name: string;
  readonly onAccept: () => void;
  readonly onReject: () => void;
}) {
  return (
    <span className="flex shrink-0 items-center gap-2">
      <button
        type="button"
        data-request-reject
        aria-label={translate(language, 'discover.connection.rejectLabel', { name })}
        onClick={onReject}
        className={`btn-press grid size-11 place-items-center rounded-full ${FOCUS}`}
        style={{ color: INK_2, backgroundColor: FIELD_FILL, outlineColor: BRAND }}
      >
        <Glyph name="x" size={16} />
      </button>
      <button
        type="button"
        data-request-accept
        aria-label={translate(language, 'discover.connection.acceptLabel', { name })}
        onClick={onAccept}
        className={`btn-press grid size-11 place-items-center rounded-full text-ios-on-brand ${FOCUS}`}
        style={{
          backgroundImage:
            'linear-gradient(135deg, color-mix(in srgb, var(--color-success) 78%, var(--color-media-backdrop)), color-mix(in srgb, var(--color-success) 58%, var(--color-media-backdrop)))',
          outlineColor: BRAND,
        }}
      >
        <Glyph name="check" size={16} />
      </button>
    </span>
  );
}

export type ConnectionHandlers = {
  readonly onAdd: (person: PersonSummary) => void;
  readonly onCancel: (request: FriendRequestRecord) => void;
  readonly onAccept: (request: FriendRequestRecord) => void;
  readonly onReject: (request: FriendRequestRecord) => void;
};

/** `ConnectionActionView` — le geste qu'une ligne de recherche offre, selon ce que la personne EST pour le lecteur. La bascule rebondit (ressort `morph` du kit). */
export function ConnectionAction(props: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly name: string;
  readonly relationship: Relationship;
  readonly handlers: ConnectionHandlers;
}) {
  if (props.relationship.kind === 'self') return null;
  return (
    <PopOn value={props.relationship.kind} className="flex shrink-0">
      <ConnectionActionFace {...props} />
    </PopOn>
  );
}

function ConnectionActionFace({
  language,
  person,
  name,
  relationship,
  handlers,
}: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly name: string;
  readonly relationship: Relationship;
  readonly handlers: ConnectionHandlers;
}) {
  switch (relationship.kind) {
    case 'self':
      return null;
    case 'blocked':
      return <StatusCapsule tone="error" data="blocked" text={translate(language, 'discover.connection.blocked')} />;
    case 'friend':
      return (
        <StatusCapsule tone="success" data="friend" glyph={<Glyph name="check" size={11} />} text={translate(language, 'discover.connection.contact')} />
      );
    case 'pendingReceived':
      return (
        <RespondButtons
          language={language}
          name={name}
          onAccept={() => handlers.onAccept(relationship.request)}
          onReject={() => handlers.onReject(relationship.request)}
        />
      );
    case 'pendingSent':
      return (
        <button
          type="button"
          data-connection="pendingSent"
          aria-label={translate(language, 'discover.connection.cancelLabel', { name })}
          onClick={() => handlers.onCancel(relationship.request)}
          className={`btn-press grid shrink-0 place-items-center rounded-chip ${FOCUS}`}
          style={{ minHeight: 44, outlineColor: BRAND }}
        >
          <span
            className="flex h-[30px] items-center gap-1 rounded-chip px-2.5 text-caption font-semibold"
            style={{ color: TONE_INK.warning, backgroundColor: toneFill('warning'), boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${TONE_INK.warning} 45%, transparent)` }}
          >
            <Glyph name="clock" size={11} />
            {translate(language, 'discover.connection.pending')}
          </span>
        </button>
      );
    case 'none':
      return (
        <button
          type="button"
          data-connection="none"
          aria-label={translate(language, 'discover.connection.addLabel', { name })}
          onClick={() => handlers.onAdd(person)}
          className={`btn-press grid shrink-0 place-items-center rounded-chip ${FOCUS}`}
          style={{ minHeight: 44, outlineColor: BRAND }}
        >
          <span className="flex h-[30px] items-center gap-1 rounded-chip px-3 text-caption font-semibold text-ios-on-brand" style={{ backgroundColor: BRAND_FILL }}>
            <DiscoverGlyph name="userPlus" size={12} />
            {translate(language, 'discover.connection.add')}
          </span>
        </button>
      );
  }
}

/** Une personne rendue par la recherche — `DiscoverTab.searchResultRow`, sans pastille de présence. */
export const PersonResultRow = memo(function PersonResultRow({
  language,
  person,
  relationship,
  handlers,
  onOpenProfile,
}: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly relationship: Relationship;
  readonly handlers: ConnectionHandlers;
  readonly onOpenProfile: (username: string) => void;
}) {
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  return (
    <li data-person={person.id} data-relationship={relationship.kind} className="flex items-center gap-3.5 py-2.5" style={{ minHeight: PERSON_ROW_HEIGHT }}>
      <PersonIdentity person={person} name={name} secondary={null} onOpenProfile={onOpenProfile} className="items-center gap-3.5">
        <PersonAvatar person={person} name={name} openProfile={false} />
        <PersonText person={person} name={name} />
      </PersonIdentity>
      <ConnectionAction language={language} person={person} name={name} relationship={relationship} handlers={handlers} />
    </li>
  );
});

/**
 * Une personne SUGGÉRÉE (#21317) — sa raison la plus forte sous son nom, puis
 * « Ajouter » et « Écrire » ; la croix l'écarte. Deux lignes : à 320 px, trois
 * gestes à côté du nom ne lui laissaient pas trente pixels.
 */
export const SuggestionPersonRow = memo(function SuggestionPersonRow({
  language,
  person,
  reason,
  look,
  relationship,
  handlers,
  onMessage,
  onDismiss,
  onOpenProfile,
  writingId,
}: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly reason: string | null;
  /** Bannière, accent, pays, langues et décor servis avec la suggestion ; absent ⇒ le verre teinté seul. */
  readonly look?: SuggestionLook | undefined;
  readonly relationship: Relationship;
  readonly handlers: ConnectionHandlers;
  readonly onMessage: (person: PersonSummary) => void;
  readonly onDismiss: (person: PersonSummary) => void;
  readonly onOpenProfile: (username: string) => void;
  /** La personne dont la conversation est en train de s'ouvrir — son « Écrire » est occupé. */
  readonly writingId: string | null;
}) {
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const accent = personAccentOf({ id: person.id, name, served: look?.accentColor });
  const rowRef = useRowExit();
  return (
    <FriendGlass
      rowRef={rowRef}
      accent={accent}
      banner={look === undefined ? undefined : { photo: look.bannerUrl, decor: look.profileDecor, height: SUGGESTION_ROW_BANNER_HEIGHT }}
      data-suggestion={person.id}
      data-row={person.id}
      data-relationship={relationship.kind}
      className={`${GLASS_ROW} grid gap-1 px-3 pb-1.5 ${look === undefined ? 'pt-2.5' : 'pt-3.5'}`}
    >
      <span className="flex items-start gap-3">
        <PersonIdentity
          person={person}
          name={name}
          secondary={reason}
          marks={look === undefined ? [] : personMarksSpoken(language, look.languages, look.countryCode)}
          onOpenProfile={onOpenProfile}
          className="items-start gap-3"
        >
          <PersonAvatar person={person} name={name} color={accent} openProfile={false} />
          <PersonText person={person} name={name} hideHandle={reason !== null} {...(look === undefined ? {} : { className: 'pt-[34px]' })}>
            {reason === null ? null : (
              <span data-suggestion-reason className="line-clamp-2 text-caption" style={{ color: INK_2 }}>
                {reason}
              </span>
            )}
            {look === undefined ? null : <PersonMarks language={language} languages={look.languages} countryCode={look.countryCode} />}
          </PersonText>
        </PersonIdentity>
        <button
          type="button"
          data-suggestion-dismiss
          aria-label={translate(language, 'friends.suggestions.dismissLabel', { name })}
          onClick={() => onDismiss(person)}
          className={`btn-press -me-2 -mt-2.5 grid size-11 shrink-0 place-items-center rounded-full ${INSET_FOCUS}`}
          style={{ outlineColor: BRAND }}
        >
          <span className="friend-glass__disc">
            <Glyph name="x" size={12} />
          </span>
        </button>
      </span>
      <span className="flex items-center justify-end gap-2">
        <MeeshyGlassButton
          label={translate(language, 'friends.suggestions.messageLabel', { name })}
          glyph={<DiscoverGlyph name="chatCircle" size={20} />}
          size={40}
          glyphTint={BRAND}
          busy={writingId === person.id}
          data={{ 'data-suggestion-message': '' }}
          onPress={() => onMessage(person)}
        />
        <ConnectionAction language={language} person={person} name={name} relationship={relationship} handlers={handlers} />
      </span>
    </FriendGlass>
  );
});

/** Une demande REÇUE — `RequestsTab.receivedRow` : message ou intention, heure, refuser et accepter. */
export const ReceivedRequestRow = memo(function ReceivedRequestRow({
  language,
  request,
  now,
  onAccept,
  onReject,
  levelCaption = null,
}: {
  readonly language: InterfaceLanguage;
  readonly request: FriendRequestRecord;
  readonly now: Date;
  readonly onAccept: (request: FriendRequestRecord) => void;
  readonly onReject: (request: FriendRequestRecord) => void;
  /** Le cran qu'une demande de montée vise (« Demande le niveau Proche », #13938) ; absent pour une demande d'Ami. */
  readonly levelCaption?: string | null;
}) {
  const name = personNameOf(request.sender, translate(language, 'discover.unknown'));
  const accent = requestAccentOf(request.sender, name);
  const rowRef = useRowExit();
  return (
    <FriendGlass rowRef={rowRef} accent={accent} data-request={request.id} data-row={request.id} data-request-bucket="received" className={`${GLASS_ROW} flex items-center gap-3 px-3 py-3`} style={{ minHeight: PERSON_ROW_HEIGHT }}>
      <PersonAvatar person={request.sender} name={name} color={accent} />
      <PersonText person={request.sender} name={name}>
        {request.message === null || request.message === undefined ? null : (
          <span data-request-message className="line-clamp-2 text-caption" style={{ color: INK_2 }}>
            {request.message}
          </span>
        )}
        {levelCaption === null ? null : (
          <span data-request-level className="text-caption font-semibold" style={{ color: INK }}>
            {levelCaption}
          </span>
        )}
        <time dateTime={request.createdAt} className="text-caption font-medium" style={{ color: INK_2 }}>
          {shortRelativeTime(new Date(request.createdAt), now, language)}
        </time>
      </PersonText>
      <RespondButtons language={language} name={name} onAccept={() => onAccept(request)} onReject={() => onReject(request)} />
    </FriendGlass>
  );
});

/** Une demande ENVOYÉE — `RequestsTab.sentRow` : « En attente » et « Annuler ». */
export const SentRequestRow = memo(function SentRequestRow({
  language,
  request,
  now,
  onCancel,
  levelCaption = null,
}: {
  readonly language: InterfaceLanguage;
  readonly request: FriendRequestRecord;
  readonly now: Date;
  readonly onCancel: (request: FriendRequestRecord) => void;
  readonly levelCaption?: string | null;
}) {
  const name = personNameOf(request.receiver, translate(language, 'discover.unknown'));
  const accent = requestAccentOf(request.receiver, name);
  const rowRef = useRowExit();
  return (
    <FriendGlass rowRef={rowRef} accent={accent} data-request={request.id} data-row={request.id} data-request-bucket="sent" className={`${GLASS_ROW} flex items-center gap-3 px-3 py-3`} style={{ minHeight: PERSON_ROW_HEIGHT }}>
      <PersonAvatar person={request.receiver} name={name} color={accent} />
      <PersonText person={request.receiver} name={name}>
        <span className="flex min-w-0 items-center gap-1.5">
          <time dateTime={request.createdAt} className="truncate text-caption font-medium" style={{ color: INK_2 }}>
            {shortRelativeTime(new Date(request.createdAt), now, language)}
          </time>
          <StatusCapsule tone="warning" data="pendingSent" glyph={<Glyph name="clock" size={11} />} text={translate(language, 'discover.connection.pending')} />
        </span>
        {levelCaption === null ? null : (
          <span data-request-level className="text-caption font-semibold" style={{ color: INK }}>
            {levelCaption}
          </span>
        )}
      </PersonText>
      <button
        type="button"
        data-request-cancel
        aria-label={translate(language, 'discover.connection.cancelLabel', { name })}
        onClick={() => onCancel(request)}
        className={`btn-press grid shrink-0 place-items-center rounded-chip ${FOCUS}`}
        style={{ minHeight: 44, outlineColor: BRAND }}
      >
        <span
          className="flex h-[30px] items-center rounded-chip px-3 text-caption font-semibold"
          style={{ color: TONE_INK.error, backgroundColor: 'var(--friend-capsule-base, transparent)', boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${TONE_INK.error} 40%, transparent)` }}
        >
          {translate(language, 'discover.requests.cancel')}
        </span>
      </button>
    </FriendGlass>
  );
});

export function BlockedList({ listRef, children }: { readonly listRef: (node: HTMLElement | null) => void; readonly children: ReactNode }) {
  const exitRef = useRowExit();
  const attach = (node: HTMLUListElement | null) => {
    exitRef(node);
    listRef(node);
  };
  return (
    <ul ref={attach} data-blocked-list data-discover-rise className="flex flex-col">
      {children}
    </ul>
  );
}

/** Une personne BLOQUÉE — `BlockedTab.blockedRow` : « Débloquer » demande confirmation. */
export const BlockedPersonRow = memo(function BlockedPersonRow({
  language,
  person,
  onUnblock,
}: {
  readonly language: InterfaceLanguage;
  readonly person: PersonSummary;
  readonly onUnblock: (person: PersonSummary) => void;
}) {
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const rowRef = useRowExit();
  return (
    <li ref={rowRef} data-blocked={person.id} data-row={person.id} className="flex items-center gap-3.5 px-5 py-3" style={{ borderBottom: EDGE, minHeight: PERSON_ROW_HEIGHT }}>
      <PersonAvatar person={person} name={name} />
      <PersonText person={person} name={name} />
      <button
        type="button"
        data-unblock
        aria-label={translate(language, 'discover.blocked.unblockLabel', { name })}
        onClick={() => onUnblock(person)}
        className={`btn-press grid shrink-0 place-items-center rounded-chip ${FOCUS}`}
        style={{ minHeight: 44, outlineColor: BRAND }}
      >
        <span
          className="flex h-[30px] items-center rounded-chip px-3 text-caption font-semibold"
          style={{ color: TONE_INK.warning, boxShadow: `inset 0 0 0 1px color-mix(in srgb, ${TONE_INK.warning} 40%, transparent)` }}
        >
          {translate(language, 'discover.blocked.unblock')}
        </span>
      </button>
    </li>
  );
});

export type InviteStatus = 'idle' | 'sending' | 'sent' | 'invalid' | 'conflict' | 'offline' | 'error';

const INVITE_FEEDBACK = {
  invalid: 'discover.invite.invalid',
  conflict: 'discover.invite.conflict',
  offline: 'discover.invite.offline',
  error: 'discover.invite.error',
} as const;

/** `DiscoverTab.emailInviteCard` — l'adresse, « Envoyer », et ce que la passerelle a répondu, sous le champ. */
export function InviteCard({
  language,
  email,
  sentTo,
  status,
  onEmailChange,
  onSubmit,
}: {
  readonly language: InterfaceLanguage;
  readonly email: string;
  readonly sentTo: string;
  readonly status: InviteStatus;
  readonly onEmailChange: (email: string) => void;
  readonly onSubmit: () => void;
}) {
  const fieldId = useId();
  const feedbackId = useId();
  const feedback =
    status === 'sent'
      ? translate(language, 'discover.invite.sent', { email: sentTo })
      : status === 'idle' || status === 'sending'
        ? null
        : translate(language, INVITE_FEEDBACK[status]);
  const failed = status !== 'sent' && feedback !== null;
  return (
    <form
      data-discover-invite
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        onSubmit();
      }}
      className="mx-4 grid gap-2.5 rounded-card p-3.5"
      style={{ backgroundColor: 'var(--color-ios-card)', boxShadow: EDGE.replace('1px solid', '0 0 0 1px') }}
    >
      <label htmlFor={fieldId} className="flex items-center gap-2 text-body font-semibold" style={{ color: INK }}>
        <span aria-hidden="true" style={{ color: BRAND }}>
          <DiscoverGlyph name="envelopeSimple" size={16} />
        </span>
        {translate(language, 'discover.invite.title')}
      </label>
      <div className="flex items-center gap-2.5">
        <input
          id={fieldId}
          type="email"
          inputMode="email"
          autoComplete="email"
          autoCapitalize="none"
          spellCheck={false}
          data-discover-invite-email
          placeholder={translate(language, 'discover.invite.placeholder')}
          value={email}
          onInput={(event) => onEmailChange(event.currentTarget.value)}
          aria-invalid={status === 'invalid' || status === 'conflict'}
          {...(feedback === null ? {} : { 'aria-describedby': feedbackId })}
          className="w-0 min-w-0 flex-1 rounded-tile px-3 text-body focus-visible:outline-2"
          style={{ minHeight: 44, color: INK, backgroundColor: FIELD_FILL, outlineColor: BRAND }}
        />
        <button
          type="submit"
          data-discover-invite-send
          disabled={email.trim() === '' || status === 'sending'}
          aria-label={translate(language, 'discover.invite.sendLabel')}
          className={`btn-press grid shrink-0 place-items-center rounded-chip px-4 text-caption font-semibold text-ios-on-brand disabled:opacity-60 ${FOCUS}`}
          style={{ minHeight: 44, backgroundColor: BRAND_FILL, outlineColor: BRAND }}
        >
          {translate(language, status === 'sending' ? 'discover.invite.sending' : 'discover.invite.send')}
        </button>
      </div>
      {feedback === null ? null : (
        <p
          id={feedbackId}
          role={failed ? 'alert' : 'status'}
          data-discover-invite-feedback={status}
          className="text-caption font-medium"
          style={{ color: failed ? TONE_INK.error : TONE_INK.success }}
        >
          {feedback}
        </p>
      )}
    </form>
  );
}

/**
 * `DiscoverTab.searchBar` — la loupe, le champ, « effacer » dès qu'il y a une
 * saisie. Posé dans `Field`, le champ commun (bord de focus, icône), comme la
 * recherche des communautés ; un `type="search"` natif aurait ajouté la croix
 * du navigateur à côté de la nôtre — deux « effacer » pour un geste. La saisie
 * s'écoute en `onInput`, la convention des champs texte du dépôt
 * (`test-support/react-events-probe.test.tsx`) : c'est elle qu'un témoin monté
 * peut rejouer.
 */
export function DiscoverSearchField({
  language,
  value,
  onChange,
  label,
}: {
  readonly language: InterfaceLanguage;
  readonly value: string;
  readonly onChange: (value: string) => void;
  /** Le nom du champ, déjà traduit ; absent, celui de la recherche de personnes. */
  readonly label?: string;
}) {
  const [focused, setFocused] = useState(false);
  const name = label ?? translate(language, 'discover.search.label');
  return (
    <Field id="discover-search" icon="magnifyingGlass" tint={BRAND} focused={focused}>
      {({ id, describedBy }) => (
        <>
          <input
            id={id}
            type="text"
            role="searchbox"
            inputMode="search"
            enterKeyHint="search"
            autoCapitalize="none"
            autoComplete="off"
            spellCheck={false}
            data-discover-search
            aria-describedby={describedBy}
            aria-label={name}
            placeholder={name}
            value={value}
            onInput={(event) => onChange(event.currentTarget.value)}
            onFocus={() => setFocused(true)}
            onBlur={() => setFocused(false)}
            className="w-0 min-w-0 flex-1 bg-transparent text-body outline-none"
            style={{ minHeight: 44, color: INK }}
          />
          {value === '' ? null : (
            <button
              type="button"
              data-discover-search-clear
              aria-label={translate(language, 'discover.search.clear')}
              onClick={() => onChange('')}
              className="btn-press -me-3 grid size-11 shrink-0 place-items-center rounded-chip focus-visible:outline-2"
              style={{ color: INK_2, outlineColor: BRAND }}
            >
              <Glyph name="x" size={14} />
            </button>
          )}
        </>
      )}
    </Field>
  );
}

export function DiscoverEmpty({
  glyph,
  title,
  subtitle,
  data,
  children,
}: {
  readonly glyph: ReactNode;
  readonly title: string;
  readonly subtitle?: string;
  readonly data: string;
  readonly children?: ReactNode;
}) {
  return (
    <div data-discover-empty={data} className="grid flex-1 content-center justify-items-center gap-3 px-6 py-10 text-center">
      <span aria-hidden="true" style={{ color: BRAND }}>
        {glyph}
      </span>
      <p className="text-body font-semibold" style={{ color: INK }}>
        {title}
      </p>
      {subtitle === undefined ? null : (
        <p className="text-caption" style={{ color: INK_2 }}>
          {subtitle}
        </p>
      )}
      {children}
    </div>
  );
}

/** Erreur À CACHE VIDE — sur un cache non vide, la liste reste. Le bloc d'état du kit, comme « Mes amis ». */
export function DiscoverError({
  language,
  online,
  retrying = false,
  onRetry,
}: {
  readonly language: InterfaceLanguage;
  readonly online: boolean;
  readonly retrying?: boolean;
  readonly onRetry: () => void;
}) {
  return (
    <div data-discover-error className="grid flex-1 content-center px-6 py-10">
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={translate(language, online ? 'discover.error.title' : 'discover.offline.title')}
        message={translate(language, online ? 'discover.error.body' : 'discover.offline.body')}
        primary={{ title: translate(language, 'discover.retry'), perform: onRetry, isPending: retrying, data: { 'data-discover-retry': '' } }}
      />
    </div>
  );
}

/**
 * Hors ligne. Sur un cache non vide, la liste reste et l'annonce le dit ; à
 * cache FROID (#6419), rien n'a jamais été chargé : l'annonce dit ce qui se
 * passera au retour du réseau, jamais « la liste du dernier chargement ».
 */
export function DiscoverOfflineNotice({ language, cold }: { readonly language: InterfaceLanguage; readonly cold: boolean }) {
  return (
    <div role="status" data-discover-offline={cold ? 'cold' : 'cached'} className="flex items-start gap-3 px-5 py-3" style={{ borderBottom: EDGE }}>
      <span aria-hidden="true" className="pt-0.5" style={{ color: TONE_INK.warning }}>
        <Glyph name="warningCircle" size={18} />
      </span>
      <span className="grid gap-0.5">
        <span className="text-body font-semibold" style={{ color: INK }}>
          {translate(language, 'discover.offline.title')}
        </span>
        <span className="text-caption" style={{ color: INK_2 }}>
          {translate(language, cold ? 'discover.offline.cold.body' : 'discover.offline.body')}
        </span>
      </span>
    </div>
  );
}

const SKELETON_ROWS = [0, 1, 2, 3] as const;

export function DiscoverSkeleton() {
  return (
    <div aria-hidden="true" data-discover-skeleton className="flex flex-col">
      {SKELETON_ROWS.map((i) => (
        <MeeshyPersonRowSkeleton key={i} />
      ))}
    </div>
  );
}

/**
 * **LA CONFIRMATION DE DÉBLOCAGE VIT DÉSORMAIS DANS `ConfirmDialog`**
 * (revue-correction #6149, défaut majeur 2, issue #7858) — c'était la
 * SECONDE copie divergente du dépôt : `<dialog>` + `showModal()` recopiés,
 * un geste destructif en blanc sur `--color-warning` mêlé de noir. Le composant
 * partagé (`components/confirm-dialog.tsx`) est monté directement par
 * `routes/discover.tsx`, qui porte déjà le NOM (« celui qu'on débloque »)
 * dans ses libellés.
 */
