import type { ComponentProps } from 'react';

import { manageText } from '@/lib/i18n-conversation-manage-catalog';
import { translate } from '@/lib/i18n-catalog';

import { ConversationSettingsSection } from './conversation-settings-section';
import { Sheet } from './sheet';

/**
 * **LES RÉGLAGES D'UN GROUPE, DERRIÈRE LA ROUE DE SA FICHE** (#17909) — `ConversationSettingsView` : une feuille posée
 * par-dessus la fiche, que son chevron ou le retour referme en rendant la fiche où elle en était.
 */
export function ConversationSettingsSheet({ onClose, ...section }: ComponentProps<typeof ConversationSettingsSection> & { readonly onClose: () => void }) {
  const { language } = section;
  return (
    <Sheet title={manageText(language, 'conversationManage.settings.section')} backLabel={translate(language, 'common.back')} bodyAs="div" onClose={onClose}>
      <div className="flex-1 overflow-y-auto pt-2">
        <ConversationSettingsSection {...section} />
      </div>
    </Sheet>
  );
}
