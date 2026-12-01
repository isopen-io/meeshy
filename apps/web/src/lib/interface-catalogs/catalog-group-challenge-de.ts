import type { GroupChallengeCatalog } from '@/lib/i18n-group-challenge-catalog';

/** LE DÉFI DE GROUPE (#21069) — voir le doc-comment de `catalog-group-challenge-fr.ts`. */
const de = {
  'groupChallenge.section': 'Herausforderung der Gruppe',
  'groupChallenge.intro': 'Wähle die Herausforderung, die die Gruppe diese Woche gemeinsam annimmt.',
  'groupChallenge.chosen': 'Die Herausforderung der Woche',
  'groupChallenge.template.group-messages': 'Geschriebene Nachrichten',
  'groupChallenge.template.group-voice': 'Sprachnachrichten',
  'groupChallenge.template.group-reactions': 'Reaktionen',
  'groupChallenge.template.group-prism': 'Nachrichten in einer anderen Sprache',
  'groupChallenge.template.unknown': 'Herausforderung der Gruppe',
  'groupChallenge.targets': 'Dein Anteil: {part} · Gemeinsam: {common}',
  'groupChallenge.progress': 'Gemeinsam: {total} von {common} · Dein Anteil: {mine} von {part}',
  'groupChallenge.done': 'Herausforderung gemeinsam gemeistert!',
  'groupChallenge.sign': 'Deine Ahnen grüßen deinen Anteil an der Herausforderung.',
  'groupChallenge.choose': '„{name}“ wählen',
  'groupChallenge.offline': 'Offline: Geh wieder online, um zu wählen.',
  'groupChallenge.refusal.not-member': 'Du gehörst nicht mehr zu dieser Gruppe.',
  'groupChallenge.refusal.not-a-group': 'Eine Herausforderung braucht mindestens drei Mitglieder.',
  'groupChallenge.refusal.already-chosen': 'Die Gruppe hat die Herausforderung dieser Woche schon gewählt.',
  'groupChallenge.refusal.not-offered': 'Diese Herausforderung wird diese Woche nicht mehr angeboten.',
  'groupChallenge.refusal.generic': 'Die Wahl hat nicht geklappt. Versuch es gleich wieder.',
} satisfies GroupChallengeCatalog;

export default de;
