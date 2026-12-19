/** LE SOMMEIL DÉDUIT (#18740) — les clés `sleep.*`, source française : `catalog-sleep-fr.ts`. */
import type { SleepCatalog } from '../i18n-sleep-catalog';

const pt = {
  'sleep.detail.title': 'Sono',
  'sleep.detail.asleep': 'Dormindo desde {time}',
  'sleep.detail.awake': 'De pé desde {time}',
  'sleep.announce.woke': '{name} acordou às {time}',
  'sleep.announce.wokeSomeone': 'Uma pessoa Próxima acordou às {time}',
  'sleep.share.title': 'Compartilhar meu sono',
  'sleep.share.explain': '{name} vê se você está dormindo ou de pé, e desde quando.',
  'sleep.share.needsConsent': 'Primeiro dê seu consentimento no seu perfil, em “Compartilhar meu sono”.',
  'sleep.global.title': 'Compartilhar meu sono',
  'sleep.global.what': 'O que é compartilhado: se você está dormindo ou de pé, e desde quando, deduzido da carga noturna do seu telefone.',
  'sleep.global.who': 'Com quem: só os Próximos e o Sangue a quem você abrir, um por um.',
  'sleep.global.withdraw': 'Para retirar, desative aqui: é imediato.',
  'sleep.global.question': 'De onde vem o que eu compartilho?',
  'sleep.global.webNote': 'Seu telefone deduz sozinho. Este navegador não lê nem a carga nem a atividade dele: aqui você só pode corrigir.',
  'sleep.global.minor': 'Este compartilhamento é reservado a quem tem 15 anos ou mais.',
  'sleep.global.stale': 'O texto do consentimento mudou: leia de novo e tente outra vez.',
  'sleep.manual.title': 'Corrigir agora',
  'sleep.manual.asleep': 'Vou dormir',
  'sleep.manual.awake': 'Estou de pé',
  'sleep.manual.sent': 'Anotado.',
  'sleep.settings.failed': 'Não foi possível salvar o ajuste.',
  'sleep.settings.offline': 'Offline: o ajuste não foi salvo.',
  'sleep.settings.busy': 'Tente de novo em um instante.',
} as const satisfies SleepCatalog;

export default pt;
