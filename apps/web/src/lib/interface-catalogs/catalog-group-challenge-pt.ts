import type { GroupChallengeCatalog } from '@/lib/i18n-group-challenge-catalog';

/** LE DÉFI DE GROUPE (#21069) — voir le doc-comment de `catalog-group-challenge-fr.ts`. */
const pt = {
  'groupChallenge.section': 'Desafio do grupo',
  'groupChallenge.intro': 'Escolha o desafio que o grupo vai encarar unido nesta semana.',
  'groupChallenge.chosen': 'O desafio da semana',
  'groupChallenge.template.group-messages': 'Mensagens escritas',
  'groupChallenge.template.group-voice': 'Mensagens de voz',
  'groupChallenge.template.group-reactions': 'Reações',
  'groupChallenge.template.group-prism': 'Mensagens em outro idioma',
  'groupChallenge.template.unknown': 'Desafio do grupo',
  'groupChallenge.targets': 'Sua parte: {part} · Juntos: {common}',
  'groupChallenge.progress': 'Juntos: {total} de {common} · Sua parte: {mine} de {part}',
  'groupChallenge.done': 'Desafio cumprido juntos!',
  'groupChallenge.sign': 'Seus ancestrais saúdam sua parte do desafio.',
  'groupChallenge.choose': 'Escolher “{name}”',
  'groupChallenge.offline': 'Sem conexão: volte a ficar online para escolher.',
  'groupChallenge.refusal.not-member': 'Você não faz mais parte deste grupo.',
  'groupChallenge.refusal.not-a-group': 'Um desafio precisa de pelo menos três membros.',
  'groupChallenge.refusal.already-chosen': 'O grupo já escolheu o desafio desta semana.',
  'groupChallenge.refusal.not-offered': 'Este desafio não é mais proposto nesta semana.',
  'groupChallenge.refusal.generic': 'A escolha não foi concluída. Tente de novo.',
} satisfies GroupChallengeCatalog;

export default pt;
