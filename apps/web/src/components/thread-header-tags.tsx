import { apiDeps } from '@/lib/api/deps';
import { useConversationCategories } from '@/lib/api/conversation-categories';
import { categoryIdOf, tagsOf } from '@/lib/api/preferences';
import { appQueryClient } from '@/lib/api/query-client';
import type { Conversation } from '@/lib/api/types';

export function ThreadHeaderTags({ conversation, enabled }: { readonly conversation: Conversation; readonly enabled: boolean }) {
  const categories = useConversationCategories(apiDeps, enabled, appQueryClient);
  const categoryId = categoryIdOf(conversation);
  const category = categoryId === undefined ? undefined : categories.find((candidate) => candidate.id === categoryId)?.name;
  const chips = [...(category === undefined ? [] : [category]), ...tagsOf(conversation)];
  if (chips.length === 0) return null;
  return (
    <div data-thread-tags="" className="scrollbar-none pointer-events-auto relative flex gap-1 overflow-x-auto">
      {chips.map((chip, index) => (
        <span
          key={`${index}-${chip}`}
          data-thread-tag=""
          className="shrink-0 rounded-chip px-2 py-0.5 text-mini font-semibold"
          style={{ color: 'var(--accent)', border: '0.5px solid var(--accent)' }}
        >
          {chip}
        </span>
      ))}
    </div>
  );
}
