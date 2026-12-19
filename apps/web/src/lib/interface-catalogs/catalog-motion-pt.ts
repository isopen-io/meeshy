/** LE MODE DE DÉPLACEMENT (#18742) — les clés `motion.*`, source française : `catalog-motion-fr.ts`. */
import type { MotionCatalog } from '../i18n-motion-catalog';

const pt = {
  'motion.detail.title': 'Deslocamento',
  'motion.walking.minutes': 'A pé há {count} min',
  'motion.walking.time': 'A pé desde as {time}',
  'motion.walking.hours': 'A pé há {hours} h {minutes} min',
  'motion.cycling.minutes': 'De bicicleta há {count} min',
  'motion.cycling.time': 'De bicicleta desde as {time}',
  'motion.cycling.hours': 'De bicicleta há {hours} h {minutes} min',
  'motion.automotive.minutes': 'De carro há {count} min',
  'motion.automotive.time': 'De carro desde as {time}',
  'motion.automotive.hours': 'De carro há {hours} h {minutes} min',
  'motion.transit.minutes': 'De transporte público há {count} min',
  'motion.transit.time': 'De transporte público desde as {time}',
  'motion.transit.hours': 'De transporte público há {hours} h {minutes} min',
  'motion.stationary.minutes': 'Sem se deslocar há {count} min',
  'motion.stationary.time': 'Sem se deslocar desde as {time}',
  'motion.share.title': 'Compartilhar como me desloco',
  'motion.share.explain': '{name} vê se você está a pé, de bicicleta, de carro, de transporte público ou sem se deslocar, e desde quando. Nunca onde.',
  'motion.share.globalOff': 'Desativado para todos no seu perfil.',
  'motion.global.title': 'Compartilhar como me desloco',
  'motion.global.what': 'O que é compartilhado: a pé, de bicicleta, de carro, de transporte público ou sem se deslocar, e desde quando, lido pelo seu telefone. Nunca onde.',
  'motion.global.who': 'Com quem: só o Sangue a quem você abrir, um por um.',
  'motion.global.withdraw': 'Para parar, desative aqui: é imediato.',
  'motion.global.question': 'De onde vem o que eu compartilho?',
  'motion.global.webNote': 'Seu telefone lê isso sozinho. Este navegador não lê seus deslocamentos.',
  'motion.drive.title': '{name} talvez esteja ao volante',
  'motion.drive.titleSomeone': 'Esta pessoa talvez esteja ao volante',
  'motion.drive.body': 'O telefone indica um trajeto de carro, sem saber quem está ao volante.',
  'motion.drive.call': 'Ligar mesmo assim',
  'motion.drive.cancel': 'Cancelar',
  'motion.settings.failed': 'Não foi possível salvar o ajuste.',
  'motion.settings.offline': 'Offline: o ajuste não foi salvo.',
  'motion.settings.busy': 'Tente de novo em um instante.',
} as const satisfies MotionCatalog;

export default pt;
