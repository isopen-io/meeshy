import type { AvatarRingDesign } from '@meeshy/shared/types/avatar-ring-design';
import { resolveAvatarAdornments } from '@meeshy/shared/utils/avatar-adornments';

import type { Conversation } from '@/lib/api/types';
import type { InterfaceLanguage } from '@/lib/interface-language';
import { openPeekersSheet } from '@/lib/view/peekers-request';
import { usePeekersIn } from '@/lib/view/use-conversation-peeking';
import { peekerNameIn, usePeekSpoken, type NameOf } from '@/lib/view/use-peek-spoken';
import { ringRadius } from '@/lib/view/ring-radius';

import { Avatar } from './avatar';
import type { AvatarProps } from './avatar-face';
import { AvatarPeekBadge } from './avatar-peek-badge';
import { useRingOuterRadius } from './avatar-ring';

/**
 * **L'AVATAR D'UNE CONVERSATION LISTÉE** (#26258) — `Avatar`, plus 👀 tant
 * qu'on l'épie. Toute liste de conversations le monte : il lit ses propres
 * épieurs, donc lui seul se redessine quand ils changent, jamais la liste ni la
 * ligne.
 */
export function ConversationAvatar({ conversationId, ...props }: Omit<AvatarProps, 'peek'> & { readonly conversationId: string | undefined }) {
  const peeked = usePeekersIn(conversationId).length > 0;
  return <Avatar {...props} peek={(outerRadius) => <AvatarPeekBadge shown={peeked} size={props.size} outerRadius={outerRadius} />} />;
}

/** Ce que 👀 dit au lecteur d'écran, dans le nom de la ligne ; rien quand personne n'épie. */
export function PeekSpoken({
  conversationId,
  language,
  nameOf,
}: {
  readonly conversationId: string;
  readonly language: InterfaceLanguage;
  readonly nameOf?: NameOf | undefined;
}) {
  const spoken = usePeekSpoken(conversationId, language, nameOf);
  return spoken === undefined ? null : (
    <span data-peek-spoken="" className="sr-only">
      {spoken}
    </span>
  );
}

/** « Awa épie la conversation », sous le nom de l'en-tête (#26295) ; rien quand personne n'épie. */
export function ThreadPeekLine({ conversationId, language, nameOf }: { readonly conversationId: string; readonly language: InterfaceLanguage; readonly nameOf: NameOf }) {
  const spoken = usePeekSpoken(conversationId, language, nameOf, 'manyShort');
  return spoken === undefined ? null : (
    <p data-thread-peeking="" className="pointer-events-none relative truncate text-mini font-semibold" style={{ color: 'var(--color-ios-ink)' }}>
      {spoken}
    </p>
  );
}

/** La cible tactile minimale (Apple, WCAG 2.5.5). */
const PEEK_TARGET = 44;

/**
 * La part du carré qui est à 👀 : tout, moins le coin plus proche du centre de
 * l'avatar que du signe — le visage garde son geste (même loi sur iOS et
 * Android). `reach` : l'écart du signe au centre de l'avatar, le même sur les
 * deux axes puisqu'il se pose à 45° — plus grand quand un cadre l'écarte
 * (#20532). En lecture de droite à gauche, le bouton se retourne.
 */
const peekTouchArea = (reach: number): string => `polygon(0 0, 100% 0, 100% 100%, calc(100% - ${reach}px) 100%, 0 ${reach}px)`;

/**
 * **👀 SE TOUCHE** (#26295) — un bouton transparent de 44 px, centré sur le
 * signe et nommé par la phrase qui le dit ; il ouvre « qui épie ». C'est le
 * FRÈRE de l'avatar, jamais son enfant : l'avatar est déjà un lien ou un
 * bouton, et il lui laisse son visage. L'hôte le pose dans une boîte `relative` à la cote de l'avatar et lui dit le
 * contour qu'il porte (`ring`) : la cible reste centrée sur le signe que ce cadre écarte ;
 * sans lui, 👀 reste un simple signe (partage, transfert, communautés).
 * Tant que la phrase n'est pas chargée, il n'existe pas : jamais sans nom.
 */
export function AvatarPeekTarget({
  conversation,
  viewerId,
  size,
  ring,
  language,
  nameOf = peekerNameIn(conversation, viewerId),
  outOfTabOrder = false,
}: {
  readonly conversation: Conversation;
  readonly viewerId: string;
  readonly size: number;
  readonly ring?: AvatarRingDesign | null | undefined;
  readonly language: InterfaceLanguage;
  readonly nameOf?: NameOf;
  readonly outOfTabOrder?: boolean;
}) {
  const spoken = usePeekSpoken(conversation.id, language, nameOf);
  const outerRadius = useRingOuterRadius(ring, size);
  const { peek } = resolveAvatarAdornments({ nominal: size, ...ringRadius(outerRadius) });
  if (spoken === undefined || !peek.drawn) return null;
  return (
    <button
      type="button"
      data-peek-target={conversation.id}
      {...(outOfTabOrder ? { tabIndex: -1 } : {})}
      aria-haspopup="dialog"
      aria-label={spoken}
      className="absolute cursor-pointer rounded-chip border-0 bg-transparent p-0 active:bg-[color-mix(in_srgb,var(--color-ios-brand)_16%,transparent)] focus-visible:outline-2 focus-visible:outline-offset-[-13px] rtl:-scale-x-100"
      style={{ top: peek.center.y - PEEK_TARGET / 2, insetInlineStart: peek.center.x - PEEK_TARGET / 2, width: PEEK_TARGET, height: PEEK_TARGET, clipPath: peekTouchArea(peek.center.x - size / 2), outlineColor: 'var(--color-ios-brand)' }}
      onClick={(event) => openPeekersSheet({ conversation, viewerId, opener: event.currentTarget })}
    />
  );
}
