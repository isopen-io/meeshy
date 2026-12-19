import type { GroupChallengeCatalog } from '@/lib/i18n-group-challenge-catalog';

/** LE DÉFI DE GROUPE (#21069) — voir le doc-comment de `catalog-group-challenge-fr.ts`. */
const it = {
  'groupChallenge.section': 'Sfida del gruppo',
  'groupChallenge.intro': 'Scegli la sfida che il gruppo affronterà insieme questa settimana.',
  'groupChallenge.chosen': 'La sfida della settimana',
  'groupChallenge.template.group-messages': 'Messaggi scritti',
  'groupChallenge.template.group-voice': 'Messaggi vocali',
  'groupChallenge.template.group-reactions': 'Reazioni',
  'groupChallenge.template.group-prism': 'Messaggi in un’altra lingua',
  'groupChallenge.template.unknown': 'Sfida del gruppo',
  'groupChallenge.targets': 'La tua parte: {part} · Insieme: {common}',
  'groupChallenge.progress': 'Insieme: {total} su {common} · La tua parte: {mine} su {part}',
  'groupChallenge.done': 'Sfida vinta insieme!',
  'groupChallenge.sign': 'I tuoi antenati salutano la tua parte della sfida.',
  'groupChallenge.choose': 'Scegli «{name}»',
  'groupChallenge.offline': 'Offline: torna online per scegliere.',
  'groupChallenge.refusal.not-member': 'Non fai più parte di questo gruppo.',
  'groupChallenge.refusal.not-a-group': 'Una sfida richiede almeno tre membri.',
  'groupChallenge.refusal.already-chosen': 'Il gruppo ha già scelto la sfida di questa settimana.',
  'groupChallenge.refusal.not-offered': 'Questa sfida non è più proposta questa settimana.',
  'groupChallenge.refusal.generic': 'La scelta non è andata a buon fine. Riprova.',
} satisfies GroupChallengeCatalog;

export default it;
