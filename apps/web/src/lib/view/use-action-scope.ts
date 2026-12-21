import { useStore } from 'zustand/react';

import { endToEndRegimeLedger, endToEndSealed } from '@/lib/end-to-end-regime-ledger';

import { menuConversationOf, menuViewerOf, type ActionScope } from './message-action-scope';
import { useServedGlobalRole } from './use-admin-access';

type ViewerInput = Parameters<typeof menuViewerOf>[0];
type ScopeConversation = NonNullable<Parameters<typeof menuConversationOf>[0]> & NonNullable<ViewerInput['conversation']> & Pick<ViewerInput, 'participants'>;

/**
 * LE LECTEUR ET SA CONVERSATION, POUR LA LOI DES GESTES (#11210, #24483) —
 * composés UNE fois par le fil : rôle de plateforme servi, ligne de
 * participation, et le régime que le registre du compte a APPRIS
 * (`endToEndRegimeLedger`, #12949). Vue chiffrée de bout en bout puis servie
 * sans mode, la conversation reste `e2ee` pour la loi : ni réaction ni épingle
 * ne s'y offrent, la passerelle les jugeant sur le régime de la conversation.
 */
export function useActionScope(input: { readonly conversationId: string; readonly viewer: ViewerInput['viewer']; readonly conversation: ScopeConversation | undefined }): ActionScope {
  const { conversationId, viewer, conversation } = input;
  const platformRole = useServedGlobalRole();
  const learnedEndToEnd = useStore(endToEndRegimeLedger, (state) => endToEndSealed(state, { conversationId }));
  return {
    viewer: menuViewerOf({ viewer, participants: conversation?.participants, conversation, platformRole }),
    conversation: menuConversationOf(conversation, { learnedEndToEnd }),
  };
}
