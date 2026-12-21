import { memo, useRef, type ReactNode } from 'react';

import { Glyph } from '@/components/glyph';
import type { FriendRequestRecord, PersonSummary } from '@/lib/api/friend-requests';
import { personNameOf } from '@/lib/discover/view';
import { translate } from '@/lib/i18n-catalog';
import { translateCircles } from '@/lib/i18n-circles-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { relationLevelIcon } from '@/lib/relations/level-labels';
import { shortRelativeTime } from '@/lib/relative-time';
import { useExitMotion } from '@/lib/view/exit-presence';
import { PERSON_ROW_HEIGHT, PersonAvatar, PersonText } from '@/routes/discover-parts';

/**
 * **LA LIGNE D'UNE DEMANDE** (#22118, jumelle web de `FriendRequestRow` iOS,
 * #22108) — UNE seule, plate comme la ligne d'un ami, pour « À répondre » et
 * « En attente » de la vue Amis comme pour les demandes de montée de Mes
 * cercles. Elle ne redit pas « En attente » : le titre de la section le dit.
 * Chacun de ses gestes est un rond de 44 px à glyphe.
 *
 * Aucune pastille de présence, comme le reste de Découvrir (D-62).
 */

export type RequestBucket = 'received' | 'sent';
export type RequestRowAction = 'reject' | 'accept' | 'ritual' | 'cancel';

export type RequestRowHandlers = {
  readonly onAccept: (request: FriendRequestRecord) => void;
  readonly onReject: (request: FriendRequestRecord) => void;
  readonly onCancel: (request: FriendRequestRecord) => void;
  /** Absent tant que l'hôte ne peut pas ouvrir le rituel : une demande de Sang garde alors « accepter », que l'hôte route vers le rituel. */
  readonly onRitual?: (userId: string, person: PersonSummary | null) => void;
};

/** Ce que la ligne offre, par sens — iso `FriendRequestRowContent.actions`. */
export function requestRowActions({ bucket, isBlood, canRitual }: { readonly bucket: RequestBucket; readonly isBlood: boolean; readonly canRitual: boolean }): readonly RequestRowAction[] {
  const ritual = isBlood && canRitual;
  if (bucket === 'received') return ['reject', ritual ? 'ritual' : 'accept'];
  return ritual ? ['ritual', 'cancel'] : ['cancel'];
}

const INK = 'var(--color-ios-ink)';
const INK_2 = 'var(--color-ios-ink-2)';
const BRAND = 'var(--color-ios-brand)';
const FIELD_FILL = 'color-mix(in srgb, var(--color-ios-ink-3) 14%, transparent)';
const FOCUS = 'focus-visible:outline-2 focus-visible:outline-offset-2';

const ROUND_LOOK: Readonly<Record<RequestRowAction, Readonly<Record<string, string>>>> = {
  reject: { color: INK_2, backgroundColor: FIELD_FILL },
  cancel: { color: INK_2, backgroundColor: FIELD_FILL },
  ritual: { color: 'var(--color-error)', backgroundColor: 'color-mix(in srgb, var(--color-error) 12%, transparent)' },
  accept: {
    color: 'var(--color-ios-on-brand)',
    backgroundImage:
      'linear-gradient(135deg, color-mix(in srgb, var(--color-success) 78%, var(--color-media-backdrop)), color-mix(in srgb, var(--color-success) 58%, var(--color-media-backdrop)))',
  },
};

function roundGlyph(action: RequestRowAction): ReactNode {
  if (action === 'accept') return <Glyph name="check" size={16} />;
  if (action === 'ritual') return <span aria-hidden="true">{relationLevelIcon('BLOOD')}</span>;
  return <Glyph name="x" size={16} />;
}

function roundLabel(language: InterfaceLanguage, action: RequestRowAction, name: string): string {
  if (action === 'reject') return translate(language, 'discover.connection.rejectLabel', { name });
  if (action === 'accept') return translate(language, 'discover.connection.acceptLabel', { name });
  if (action === 'cancel') return translate(language, 'discover.connection.cancelLabel', { name });
  return translateCircles(language, 'circles.requests.ritualLabel', { name });
}

export const FriendRequestRow = memo(function FriendRequestRow({
  language,
  request,
  bucket,
  now,
  caption,
  handlers,
  person: servedPerson,
}: {
  readonly language: InterfaceLanguage;
  readonly request: FriendRequestRecord;
  readonly bucket: RequestBucket;
  readonly now: Date;
  /** Le cran visé par une montée (« Demande le niveau Proche ») ; `null` pour une demande d'Ami. */
  readonly caption: string | null;
  readonly handlers: RequestRowHandlers;
  /** La personne de l'autre bout, quand l'hôte la connaît mieux que la charge de la demande. */
  readonly person?: PersonSummary | null;
}) {
  const person = servedPerson ?? (bucket === 'received' ? request.sender : request.receiver) ?? null;
  const otherId = bucket === 'received' ? request.senderId : request.receiverId;
  const name = personNameOf(person, translate(language, 'discover.unknown'));
  const note = bucket === 'received' && request.message !== null && request.message !== undefined && request.message !== '' ? request.message : null;
  const actions = requestRowActions({ bucket, isBlood: request.targetLevel === 'BLOOD', canRitual: handlers.onRitual !== undefined });
  const press = (action: RequestRowAction) => {
    if (action === 'accept') handlers.onAccept(request);
    else if (action === 'reject') handlers.onReject(request);
    else if (action === 'cancel') handlers.onCancel(request);
    else handlers.onRitual?.(otherId, person);
  };
  const ref = useRef<HTMLLIElement>(null);
  useExitMotion(ref);
  return (
    <li ref={ref} data-request={request.id} data-row={request.id} data-request-bucket={bucket} className="flex items-center gap-3 px-5 py-2.5" style={{ minHeight: PERSON_ROW_HEIGHT }}>
      <PersonAvatar person={person} name={name} />
      <PersonText person={person} name={name}>
        {note === null ? null : (
          <span data-request-message className="line-clamp-2 text-caption" style={{ color: INK_2 }}>
            {note}
          </span>
        )}
        {caption === null ? null : (
          <span data-request-level className="truncate text-caption font-semibold" style={{ color: INK }}>
            {caption}
          </span>
        )}
        <time dateTime={request.createdAt} className="text-caption font-medium" style={{ color: INK_2 }}>
          {shortRelativeTime(new Date(request.createdAt), now, language)}
        </time>
      </PersonText>
      <span className="flex shrink-0 items-center gap-2">
        {actions.map((action) => (
          <button
            key={action}
            type="button"
            {...{ [`data-request-${action}`]: '' }}
            aria-label={roundLabel(language, action, name)}
            onClick={() => press(action)}
            className={`btn-press grid size-11 shrink-0 place-items-center rounded-full ${FOCUS}`}
            style={{ ...ROUND_LOOK[action], outlineColor: BRAND }}
          >
            {roundGlyph(action)}
          </button>
        ))}
      </span>
    </li>
  );
});
