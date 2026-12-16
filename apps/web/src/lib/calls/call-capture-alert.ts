import type { CallScreenCaptureKind } from '@meeshy/shared/types/call-capture';

import type { CallJournalNote } from './call-journal-notes';
import type { CallMember } from './call-store';

/** La puce : QUI capture, et QUOI — une capture d'écran (une image) ou un enregistrement d'écran (une vidéo), #24123. */
export type CallCaptureAlert = { readonly member: CallMember; readonly kind: CallScreenCaptureKind };

const isScreenCaptureNote = (note: CallJournalNote): note is CallJournalNote & { readonly kind: CallScreenCaptureKind } =>
  note.kind === 'screenshot' || note.kind === 'recording';

/**
 * **UNE SEULE PUCE DE CAPTURE** (R1.2, #17963 ; `CallCaptureLedger.alert` d'iOS, `flash ?? recorders.last`, et
 * `CallCaptureViews.kt` d'Android) — quand plusieurs personnes capturent, la puce dit la capture la plus récente :
 * celle que le journal a notée en dernier parmi celles qui capturent encore, sinon la dernière arrivée qui capture.
 * Celui qui capture ne la voit pas : je ne suis pas un membre de mon appel, et ma capture entre au journal.
 *
 * Sa SORTE est celle de la note : sans note, une capture qui dure est un enregistrement — une capture ponctuelle
 * s'éteint seule, et un `kind` absent se lit `recording` (`screenCaptureKindOf`).
 */
export function captureAlertOf(members: Readonly<Record<string, CallMember>>, notes: readonly CallJournalNote[]): CallCaptureAlert | null {
  const capturing = Object.values(members).filter((member) => member.capturing);
  const latest = notes
    .filter(isScreenCaptureNote)
    .filter((note) => capturing.some((member) => member.userId === note.userId))
    .reduce<(CallJournalNote & { readonly kind: CallScreenCaptureKind }) | null>((best, note) => (best === null || note.at >= best.at ? note : best), null);
  const member = capturing.find((candidate) => candidate.userId === latest?.userId) ?? capturing.at(-1) ?? null;
  if (member === null) return null;
  return { member, kind: latest !== null && latest.userId === member.userId ? latest.kind : 'recording' };
}
