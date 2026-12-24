import type { InterfaceLanguage } from '@/lib/interface-language';
import { usePeekersIn } from '@/lib/view/use-conversation-peeking';
import { usePeekSpoken } from '@/lib/view/use-peek-spoken';

import { Avatar } from './avatar';
import type { AvatarProps } from './avatar-face';
import { AvatarPeekBadge } from './avatar-peek-badge';

/**
 * **L'AVATAR D'UNE CONVERSATION LISTÉE** (#26258) — `Avatar`, plus 👀 tant
 * qu'on l'épie. Toute liste de conversations le monte : il lit ses propres
 * épieurs, donc lui seul se redessine quand ils changent, jamais la liste ni la
 * ligne.
 */
export function ConversationAvatar({ conversationId, ...props }: Omit<AvatarProps, 'peek'> & { readonly conversationId: string | undefined }) {
  const peeked = usePeekersIn(conversationId).length > 0;
  return <Avatar {...props} peek={<AvatarPeekBadge shown={peeked} size={props.size} />} />;
}

/** Ce que 👀 dit au lecteur d'écran, dans le nom de la ligne ; rien quand personne n'épie. */
export function PeekSpoken({
  conversationId,
  language,
  nameOf,
}: {
  readonly conversationId: string;
  readonly language: InterfaceLanguage;
  readonly nameOf?: ((userId: string) => string | undefined) | undefined;
}) {
  const spoken = usePeekSpoken(conversationId, language, nameOf);
  return spoken === undefined ? null : (
    <span data-peek-spoken="" className="sr-only">
      {spoken}
    </span>
  );
}
