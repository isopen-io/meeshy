import type { ReactNode } from 'react';

import { MeeshySegmented, MeeshySegmentedPages } from '@/components/kit/meeshy-segmented';
import { translateMembership } from '@/lib/i18n-community-membership-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * **LES DEUX ONGLETS DU DÉTAIL** (#6379, #21932) — miroir du
 * `Picker(.segmented)` de `CommunityDetailScreen.swift` : Conversations, puis
 * Publications. Le segmenté et ses pages sont ceux du kit (`MeeshySegmented`
 * en rôle `tabs`, `MeeshySegmentedPages`) : un seul arrêt de tabulation, les
 * flèches dans le sens de lecture, le pouce qui glisse, le panneau qui suit.
 */
export type CommunityDetailTab = 'channels' | 'posts';

const TABS: readonly CommunityDetailTab[] = ['channels', 'posts'];

const TITLE_KEY = { channels: 'community.posts.tab.channels', posts: 'community.posts.tab.posts' } as const;

export const communityPanelId = (tab: CommunityDetailTab): string => `community-panel-${tab}`;

export function CommunityDetailTabs({
  language,
  selected,
  onSelect,
}: {
  readonly language: InterfaceLanguage;
  readonly selected: CommunityDetailTab;
  readonly onSelect: (tab: CommunityDetailTab) => void;
}) {
  return (
    <MeeshySegmented
      role="tabs"
      tone="theme"
      label={translateMembership(language, 'community.posts.tabs.label')}
      value={selected}
      onChange={onSelect}
      options={TABS.map((tab) => ({
        id: tab,
        title: translateMembership(language, TITLE_KEY[tab]),
        controls: communityPanelId(tab),
        marker: { name: 'data-community-tab', value: tab },
      }))}
    />
  );
}

export function CommunityDetailPages({
  language,
  selected,
  children,
}: {
  readonly language: InterfaceLanguage;
  readonly selected: CommunityDetailTab;
  readonly children: (tab: CommunityDetailTab) => ReactNode;
}) {
  return (
    <MeeshySegmentedPages selection={selected} order={TABS}>
      {(tab) => (
        <section id={communityPanelId(tab)} role="tabpanel" aria-label={translateMembership(language, TITLE_KEY[tab])}>
          {children(tab)}
        </section>
      )}
    </MeeshySegmentedPages>
  );
}
