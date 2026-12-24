import { useQuery } from '@tanstack/react-query';
import { useId, useMemo, useState } from 'react';
import { useStore } from 'zustand/react';

import type { ConversationsDeps } from '@/lib/api/conversations';
import { pinnedMessagesQueryOptions } from '@/lib/api/pinned-messages';
import { servedPinsShown } from '@/lib/api/served-signal-admission';
import type { Message } from '@/lib/api/types';
import { endToEndRegimeLedger, endToEndSealed } from '@/lib/end-to-end-regime-ledger';
import { translate } from '@/lib/i18n-catalog';
import { translateConversationManage } from '@/lib/i18n-conversation-manage-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import { impact } from '@/lib/view/haptics';
import { pinnedRowModel } from '@/lib/view/pinned-row';
import { useConversationManageCatalog } from '@/lib/view/use-conversation-manage-catalog';
import { useConversationDisplayLanguages } from '@/lib/view/use-conversation-display-languages';

import { Glyph } from './glyph';
import { MessageExcerpt } from './message-excerpt';
import { Sheet } from './sheet';

const PREVIEW_ROWS = 2;

function PinnedRow({ message, languages, onPick }: { readonly message: Message; readonly languages: readonly string[]; readonly onPick: (messageId: string) => void }) {
  const model = pinnedRowModel(message, { preferredLanguages: languages, now: new Date() });
  const language = currentInterfaceLanguage();
  return (
    <li>
      <button
        type="button"
        data-conversation-pinned-row=""
        onClick={() => {
          impact('light');
          onPick(model.messageId);
        }}
        className="btn-press flex w-full items-start gap-3 px-4 py-2 text-start"
        style={{ minHeight: 44, color: 'var(--color-ios-ink)' }}
      >
        <span data-pinned-glyph="" className="flex shrink-0" style={{ color: 'var(--accent)', marginTop: 2 }}>
          <Glyph name="pushPin" size={16} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="truncate text-caption font-semibold" style={{ color: 'var(--accent)' }}>
            {model.author ?? translate(language, 'common.unknown_user')}
          </span>
          <MessageExcerpt excerpt={model.excerpt} marker="data-pinned-excerpt" lines={2} />
        </span>
      </button>
    </li>
  );
}

export function ConversationPinnedSection({
  conversationId,
  deps,
  onJumpToMessage,
}: {
  readonly conversationId: string;
  readonly deps: ConversationsDeps;
  readonly onJumpToMessage?: ((messageId: string) => void) | undefined;
}) {
  const language = currentInterfaceLanguage();
  const headingId = useId();
  const languages = useConversationDisplayLanguages(conversationId);
  const query = useQuery(pinnedMessagesQueryOptions(deps, conversationId));
  const [sheetOpen, setSheetOpen] = useState(false);
  const manageReady = useConversationManageCatalog(language);
  const conversationSealed = useStore(endToEndRegimeLedger, (state) => endToEndSealed(state, { conversationId }));
  const served = query.data;
  const messages = useMemo(
    () => servedPinsShown({ sealed: conversationSealed ? { [conversationId]: true } : {} }, conversationId, served ?? []),
    [served, conversationSealed, conversationId],
  );
  if (!manageReady || messages.length === 0) return null;
  const jump = (messageId: string) => {
    setSheetOpen(false);
    onJumpToMessage?.(messageId);
  };

  return (
    <section aria-labelledby={headingId} className="pb-6" data-conversation-pinned="">
      <h4 id={headingId} className="px-4 pb-2 text-caption font-semibold uppercase" style={{ color: 'var(--color-ios-ink-2)' }}>
        {translateConversationManage(language, 'conversationManage.pinned.title')}
      </h4>
      <ul>
        {messages.slice(0, PREVIEW_ROWS).map((message) => (
          <PinnedRow key={message.id} message={message} languages={languages} onPick={jump} />
        ))}
      </ul>
      {messages.length > PREVIEW_ROWS ? (
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          aria-haspopup="dialog"
          data-conversation-pinned-see-all=""
          className="mt-1 flex w-full items-center gap-3 px-4 text-start"
          style={{ minHeight: 44, color: 'var(--color-ios-ink)' }}
        >
          <span className="flex-1 text-body font-medium" style={{ color: 'var(--accent)' }}>
            {translateConversationManage(language, 'conversationManage.pinned.see_all', { count: String(messages.length) })}
          </span>
          <Glyph name="caretDown" size={14} className="-rotate-90 rtl:rotate-90" style={{ color: 'var(--color-ios-ink-3)' }} />
        </button>
      ) : null}
      {sheetOpen ? (
        <Sheet
          title={translateConversationManage(language, 'conversationManage.pinned.title')}
          presentation="bottom"
          dialogData={{ 'data-conversation-pinned-sheet': '' }}
          onClose={() => setSheetOpen(false)}
        >
          {messages.map((message) => (
            <PinnedRow key={message.id} message={message} languages={languages} onPick={jump} />
          ))}
        </Sheet>
      ) : null}
    </section>
  );
}
