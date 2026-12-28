import { useEffect, useRef, useState } from 'react';

import { GlyphSvg } from '@/components/glyph';
import { KERNEL_GLYPHS } from '@/components/glyphs-kernel';
import { MeeshyButton } from '@/components/kit/meeshy-button';
import { MeeshyNote } from '@/components/kit/meeshy-note';
import type { KernelKey } from '@/lib/i18n-kernel';
import type { KernelChatsAnswer, KernelChatsDoor, KernelChatsPlace, KernelKeptOrigin } from '@/lib/kernel/kernel-chats-door';

import { useKernelText } from './kernel-parts';

const REFUSALS: Readonly<Record<Exclude<KernelChatsAnswer, 'reachable'>, KernelKey>> = {
  'message-gone': 'kernel.kept.messageGone',
  gone: 'kernel.kept.conversationGone',
  unreachable: 'kernel.kept.conversationUnreachable',
};

/** « Voir dans la conversation », sous un message gardé (#26055). Message refermé, la réponse n'emmène plus personne. */
export function KernelOpenConversation({ origin, chats, onOpen }: { readonly origin: KernelKeptOrigin; readonly chats: KernelChatsDoor; readonly onOpen: (place: KernelChatsPlace) => void }) {
  const text = useKernelText();
  const [answer, setAnswer] = useState<KernelChatsAnswer | null>(null);
  const [isAsking, setIsAsking] = useState(false);
  const leaving = useRef(new AbortController());
  useEffect(() => {
    leaving.current = new AbortController();
    return () => leaving.current.abort();
  }, []);
  const { conversationId, messageId } = origin;
  /** Le message a disparu et on l'a dit : le bouton n'offre plus que la conversation. */
  const isMessageGone = answer === 'message-gone';
  const ask = async (): Promise<void> => {
    const { signal } = leaving.current;
    setIsAsking(true);
    setAnswer(null);
    const said = await chats.answer({ conversationId, messageId }, signal);
    if (signal.aborted) return;
    setIsAsking(false);
    if (said === 'reachable') return onOpen({ conversationId, messageId });
    setAnswer(said);
  };
  return (
    <div className="grid justify-items-start gap-2">
      <MeeshyButton
        kind="outline"
        title={text.say(isMessageGone ? 'kernel.kept.openConversation.only' : 'kernel.kept.openConversation')}
        glyph={<GlyphSvg glyph={KERNEL_GLYPHS.chatCircle} size={18} />}
        isPending={isAsking}
        onPress={() => (isMessageGone ? onOpen({ conversationId, messageId: null }) : void ask())}
        data={{ 'data-kernel-action': 'open-conversation' }}
      />
      {answer === null || answer === 'reachable' ? null : (
        <div data-kernel-refusal={answer}>
          <MeeshyNote kind="warn" announces text={text.say(REFUSALS[answer])} />
        </div>
      )}
    </div>
  );
}
