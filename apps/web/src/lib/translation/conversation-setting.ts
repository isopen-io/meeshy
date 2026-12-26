import type { ConversationTranslationDisplay } from '@meeshy/shared/utils/translation-display';

import { appRowGestures } from '../api/app-row-gestures';
import { performPreferenceAction } from '../api/conversation-actions';
import { apiDeps } from '../api/deps';
import { appQueryClient } from '../api/query-client';
import { conversationStore } from '../conversation-store';

import { sayTranslationSettingRefused } from './setting-refused';

/**
 * « TOUJOURS TRADUIRE CETTE CONVERSATION » (#26427, #26428) — la même écriture que l'onglet Options : montrée tout de
 * suite, gardée sur l'appareil sans réseau, défaite et dite quand la passerelle la refuse. Rend `false` sur un refus.
 */
export async function writeConversationTranslationDisplay(conversationId: string, translationDisplay: ConversationTranslationDisplay): Promise<boolean> {
  const outcome = await performPreferenceAction({
    conversationId,
    patch: { translationDisplay },
    deps: { ...apiDeps, store: conversationStore, queryClient: appQueryClient, gestures: appRowGestures() },
  });
  if (outcome === 'refused') sayTranslationSettingRefused();
  return outcome !== 'refused';
}
