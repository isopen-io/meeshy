/**
 * LE DÉFI DE GROUPE (#21069, chantier #17380), FRANÇAIS — la SOURCE des clés `groupChallenge.*` : la section
 * « Défi du groupe » de la feuille de détails d'une conversation. Hors du catalogue d'interface, arrivé à son
 * plafond : chargé par la section (`i18n-group-challenge-catalog.ts`), jamais au démarrage. Le vocabulaire suit
 * le glossaire de l'épopée (`packages/shared/design/game-epic-vocabulary/`), que la garde du web lui applique.
 */
const fr = {
  'groupChallenge.section': 'Défi du groupe',
  'groupChallenge.intro': 'Choisis le défi que le groupe relèvera ensemble cette semaine.',
  'groupChallenge.chosen': 'Le défi de la semaine',
  'groupChallenge.template.group-messages': 'Messages écrits',
  'groupChallenge.template.group-voice': 'Messages vocaux',
  'groupChallenge.template.group-reactions': 'Réactions',
  'groupChallenge.template.group-prism': 'Messages dans une autre langue',
  'groupChallenge.template.unknown': 'Défi du groupe',
  'groupChallenge.targets': 'Ta part : {part} · Ensemble : {common}',
  'groupChallenge.progress': 'Ensemble : {total} sur {common} · Ta part : {mine} sur {part}',
  'groupChallenge.done': 'Défi relevé ensemble\u00a0!',
  'groupChallenge.sign': 'Tes aïeux saluent ta part du défi.',
  'groupChallenge.choose': 'Choisir « {name} »',
  'groupChallenge.offline': 'Hors ligne : reviens en ligne pour choisir.',
  'groupChallenge.refusal.not-member': 'Tu ne fais plus partie de ce groupe.',
  'groupChallenge.refusal.not-a-group': 'Un défi se joue à trois membres au moins.',
  'groupChallenge.refusal.already-chosen': 'Le groupe a déjà choisi son défi de la semaine.',
  'groupChallenge.refusal.not-offered': 'Ce défi n’est plus proposé cette semaine.',
  'groupChallenge.refusal.generic': 'Le choix n’est pas passé. Réessaie.',
} as const;

export default fr;
