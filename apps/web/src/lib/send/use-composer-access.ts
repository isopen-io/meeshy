import { useMemo } from 'react';
import { useStore } from 'zustand/react';

import type { ParticipantPermissions } from '@meeshy/shared/types/participant';

import type { Conversation } from '@/lib/api/types';
import type { SessionState } from '@/lib/api/session';
import { forgetVoicemailIntent, voicemailIntentStore, voicemailTakeOf } from '@/lib/calls/call-actions';
import { titleOf } from '@/lib/view/conversation';

import { composerRefills, type ComposerRefill } from './composer-refill';
import { guestAttachmentKindsFor, type GuestAttachments } from './guest-attachment-policy';
import { wandRecentsScopeOf } from './wand-recents-store';

export type ComposerAccess = {
  readonly rights?: ParticipantPermissions;
  readonly guestAttachments?: GuestAttachments;
  readonly refill?: ComposerRefill;
  /** « Laisser un message » (#21180) : le dictaphone du fil s'ouvre pour la messagerie de cet appel. */
  readonly voicemail?: ComposerVoicemail;
  /** Le lecteur ET la conversation (`u_<id>.<conversation>`) : les dernières combinaisons de la baguette y sont
   * gardées, sur l'appareil, sous une clé que la déconnexion efface (#24424, § E4). */
  readonly scope: string;
};

export type ComposerVoicemail = { readonly callId: string; readonly consume: () => void };

/**
 * CE QUE LE COMPOSEUR DU FIL PEUT OFFRIR (#5668, #10003) — les droits du
 * lecteur, et pour l'invité d'un lien restreint par famille (World Wide :
 * `.txt` et audio) ses familles avec le titre du fil. MÉMOÏSÉ : `Composer` est
 * un `memo`, et des props reconstruites à chaque rendu du fil le
 * redessineraient à chaque frappe d'un pair. Le texte d'un envoi redirigé qui
 * a échoué (#20075) revient au composeur de SA conversation (`refill`).
 */
export function useComposerAccess(params: {
  readonly session: SessionState;
  readonly conversationId: string;
  readonly conversation: Conversation | undefined;
  readonly viewerId: string | null;
  readonly rights: ParticipantPermissions | undefined;
}): ComposerAccess {
  const { session, conversationId, conversation, viewerId, rights } = params;
  const kinds = guestAttachmentKindsFor(session, conversationId);
  const kindsKey = kinds === null ? null : kinds.join(',');
  const title = conversation === undefined || kinds === null ? '' : titleOf(conversation, viewerId ?? '');
  const refill = useStore(composerRefills, (state) => (state.refill?.conversationId === conversationId ? state.refill : null));
  const voicemailCallId = useStore(voicemailIntentStore, (state) => voicemailTakeOf(state.intent, conversationId, Date.now()));
  return useMemo(
    () => ({
      scope: wandRecentsScopeOf({ viewerId, conversationId }),
      ...(rights === undefined ? {} : { rights }),
      ...(kinds === null ? {} : { guestAttachments: { kinds, title } }),
      ...(refill === null ? {} : { refill: { text: refill.text, attachments: refill.attachments, place: refill.place, consume: () => composerRefills.setState({ refill: null }) } }),
      ...(voicemailCallId === null ? {} : { voicemail: { callId: voicemailCallId, consume: forgetVoicemailIntent } }),
    }),
    // `kinds` se compare par sa VALEUR (`kindsKey`) : la session restaurée en rend un tableau neuf.
    [conversationId, viewerId, rights, kindsKey, title, refill, voicemailCallId],
  );
}
