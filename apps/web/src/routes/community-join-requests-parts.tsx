import { RingedAvatar } from '@/components/peer-avatar';
import { Glyph, GlyphSvg } from '@/components/glyph';
import { COMMUNITIES_GLYPHS } from '@/components/glyphs-communities';
import { GroupedSection, SECTION_INK, SECTION_INK_2 } from '@/components/grouped-section';
import type { CommunityJoinRequest } from '@/lib/api/community-join-requests';
import { communityAccent } from '@/lib/communities/view';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { initialsOf } from '@/lib/view/conversation';
import { PRESS_FEEDBACK } from '@/lib/view/press-feedback';
import { RowFailureNote, SectionCount, type RowFailure } from '@/routes/community-members-parts';

/**
 * **LES DEMANDES EN ATTENTE, EN TÊTE DE L'ÉCRAN MEMBRES** (#19871) — pour
 * l'intendant seul (administrateur, modérateur, créateur) d'une communauté qui
 * valide chaque entrée. Chaque ligne dit QUI demande (avatar, nom), D'OÙ (le
 * pays, jamais la ville) et QUAND ; deux vrais boutons de 44, nommés pour le
 * lecteur d'écran : « Accepter », « Refuser ». Le compte de la section est la
 * pastille : il dit combien attendent, « + » quand d'autres pages restent.
 *
 * Aucun point de présence : la passerelle ne sert pas celle d'un demandeur, et
 * la co-appartenance à venir n'en révèle aucune.
 */

const INK = SECTION_INK;
const INK_2 = SECTION_INK_2;
const REJECT_INK = 'var(--color-ios-ink-2)';
const ACCEPT_INK = 'var(--color-success)';
const tintOf = (ink: string) => `color-mix(in srgb, ${ink} 12%, transparent)`;
const DECISION_CLASS = 'grid size-11 shrink-0 place-items-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-2';
const DIMMABLE_TRANSITION = 'transform 100ms ease-out, opacity var(--motion-reduced-duration) var(--motion-reduced)';
const ROW_SEPARATOR = '1px solid color-mix(in srgb, var(--color-ios-ink-3) 18%, transparent)';

const regionName = (language: InterfaceLanguage, code: string): string => {
  try {
    return new Intl.DisplayNames(language, { type: 'region' }).of(code) ?? code;
  } catch {
    return code;
  }
};

const askedOn = (language: InterfaceLanguage, iso: string): string | null => {
  const at = new Date(iso);
  return Number.isNaN(at.getTime()) ? null : new Intl.DateTimeFormat(language, { dateStyle: 'medium' }).format(at);
};

export function JoinRequestsSection({
  language,
  requests,
  hasMore,
  busy,
  pendingIds = new Set<string>(),
  onAccept,
  onReject,
  onMore,
  failure = null,
}: {
  readonly language: InterfaceLanguage;
  readonly requests: readonly CommunityJoinRequest[];
  readonly failure?: (RowFailure & { readonly requestId: string }) | null;
  readonly hasMore: boolean;
  readonly busy: boolean;
  readonly pendingIds?: ReadonlySet<string>;
  readonly onAccept: (request: CommunityJoinRequest) => void;
  readonly onReject: (request: CommunityJoinRequest) => void;
  readonly onMore: () => void;
}) {
  const count = `${new Intl.NumberFormat(language).format(requests.length)}${hasMore ? '+' : ''}`;
  return (
    <GroupedSection
      id="community-join-requests"
      title={translateMembership(language, 'community.members.requests.section')}
      trail={<SectionCount count={count} marker="data-community-join-requests-count" />}
      icon={<GlyphSvg glyph={COMMUNITIES_GLYPHS.clock} size={12} />}
    >
      <ul data-community-join-requests>
        {requests.map((request, index) => (
          <JoinRequestRow
            key={request.id}
            language={language}
            request={request}
            first={index === 0}
            pending={busy || pendingIds.has(request.id)}
            onAccept={() => onAccept(request)}
            onReject={() => onReject(request)}
            failure={failure?.requestId === request.id ? failure : null}
          />
        ))}
      </ul>
      {hasMore ? (
        <button
          type="button"
          data-community-join-requests-more
          onClick={onMore}
          className={`flex min-h-11 w-full items-center justify-center text-caption font-semibold ${PRESS_FEEDBACK} focus-visible:outline-2 focus-visible:-outline-offset-2`}
          style={{ color: 'var(--color-ios-brand)', borderTop: ROW_SEPARATOR }}
        >
          {translateMembership(language, 'community.members.requests.more')}
        </button>
      ) : null}
    </GroupedSection>
  );
}

function JoinRequestRow({
  language,
  request,
  first,
  pending,
  onAccept,
  onReject,
  failure,
}: {
  readonly language: InterfaceLanguage;
  readonly request: CommunityJoinRequest;
  readonly failure: RowFailure | null;
  readonly first: boolean;
  readonly pending: boolean;
  readonly onAccept: () => void;
  readonly onReject: () => void;
}) {
  const date = askedOn(language, request.createdAt);
  const meta = [request.country === null ? null : regionName(language, request.country), date === null ? null : translateMembership(language, 'community.members.requests.asked', { date })]
    .filter((part): part is string => part !== null)
    .join(' · ');
  return (
    <li data-community-join-request={request.id} data-row={request.id} style={first ? undefined : { borderTop: ROW_SEPARATOR }}>
      <div className="flex items-center gap-3 px-3.5 py-2" style={{ minHeight: 60 }}>
        <span aria-hidden="true" className="shrink-0">
          <RingedAvatar
            ringRef={null}
            initials={initialsOf(request.name)}
            color={communityAccent(request.name)}
            size={40}
            {...(request.avatar === null ? {} : { src: request.avatar })}
          />
        </span>
        <span className="grid min-w-0 flex-1 gap-0.5">
          <span className="truncate text-body font-semibold" style={{ color: INK }}>
            {request.name}
          </span>
          {meta === '' ? null : (
            <span data-community-join-request-meta className="truncate text-caption" style={{ color: INK_2 }}>
              {meta}
            </span>
          )}
        </span>
        <button
          type="button"
          data-community-join-request-reject
          aria-label={translateMembership(language, 'community.members.requests.rejectLabel', { name: request.name })}
          disabled={pending}
          onClick={onReject}
          className={`${DECISION_CLASS} ${PRESS_FEEDBACK}`}
          style={{ color: REJECT_INK, backgroundColor: tintOf(REJECT_INK), outlineColor: REJECT_INK, opacity: pending ? 0.55 : 1, transition: DIMMABLE_TRANSITION }}
        >
          <Glyph name="x" size={16} />
        </button>
        <button
          type="button"
          data-community-join-request-accept
          aria-label={translateMembership(language, 'community.members.requests.acceptLabel', { name: request.name })}
          disabled={pending}
          onClick={onAccept}
          className={`${DECISION_CLASS} ${PRESS_FEEDBACK}`}
          style={{ color: ACCEPT_INK, backgroundColor: tintOf(ACCEPT_INK), outlineColor: ACCEPT_INK, opacity: pending ? 0.55 : 1, transition: DIMMABLE_TRANSITION }}
        >
          <Glyph name="check" size={16} />
        </button>
      </div>
      <RowFailureNote failure={failure} />
    </li>
  );
}
