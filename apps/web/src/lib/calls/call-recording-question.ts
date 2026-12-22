import type { CallRecordingKind } from '@meeshy/shared/types/call-recording';

import { translateCallRecording as translate } from '@/lib/i18n-call-recording-catalog';
import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * LA QUESTION D'ACCORD D'ENREGISTREMENT, UNE SEULE PHRASE (#24264) : la carte (`components/call-recording-layer.tsx`)
 * et la notification de l'onglet masqué (`call-recording-away-live.ts`) posent la même, dans la langue de
 * l'interface, avec le nom du demandeur — « Un participant » quand l'appel ne le connaît pas.
 */
export function callRecordingQuestion({ language, recordingKind, requesterName }: { readonly language: InterfaceLanguage; readonly recordingKind: CallRecordingKind; readonly requesterName: string | null }): string {
  const name = requesterName ?? translate(language, 'callRecording.someone');
  return translate(language, recordingKind === 'video' ? 'callRecording.askVideo' : 'callRecording.ask', { name });
}
