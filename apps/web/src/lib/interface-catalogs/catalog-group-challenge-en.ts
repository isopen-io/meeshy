import type { GroupChallengeCatalog } from '@/lib/i18n-group-challenge-catalog';

/** LE DÉFI DE GROUPE (#21069) — voir le doc-comment de `catalog-group-challenge-fr.ts`. */
const en = {
  'groupChallenge.section': 'Group challenge',
  'groupChallenge.intro': 'Pick the challenge the group will take on together this week.',
  'groupChallenge.chosen': 'This week’s challenge',
  'groupChallenge.template.group-messages': 'Written messages',
  'groupChallenge.template.group-voice': 'Voice messages',
  'groupChallenge.template.group-reactions': 'Reactions',
  'groupChallenge.template.group-prism': 'Messages in another language',
  'groupChallenge.template.unknown': 'Group challenge',
  'groupChallenge.targets': 'Your share: {part} · Together: {common}',
  'groupChallenge.progress': 'Together: {total} of {common} · Your share: {mine} of {part}',
  'groupChallenge.done': 'Challenge met together!',
  'groupChallenge.sign': 'Your ancestors salute your share of the challenge.',
  'groupChallenge.choose': 'Choose “{name}”',
  'groupChallenge.offline': 'Offline: come back online to choose.',
  'groupChallenge.refusal.not-member': 'You’re no longer part of this group.',
  'groupChallenge.refusal.not-a-group': 'A challenge needs at least three members.',
  'groupChallenge.refusal.already-chosen': 'The group has already picked this week’s challenge.',
  'groupChallenge.refusal.not-offered': 'This challenge is no longer offered this week.',
  'groupChallenge.refusal.generic': 'The choice didn’t go through. Try again.',
} satisfies GroupChallengeCatalog;

export default en;
