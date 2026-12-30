import type { PhoneRecoveryCatalog } from '@/lib/i18n-phone-recovery-catalog';

/** Récupérer son compte par téléphone, reprendre son numéro — voir `catalog-phone-recovery-fr.ts`. */
const es = {
  'phoneRecovery.lead': 'Recibe un código por SMS.',
  'phoneRecovery.find': 'Buscar mi cuenta',
  'phoneRecovery.found': 'Cuenta encontrada. Escribe su usuario y su correo completos para recibir el código.',
  'phoneRecovery.found.username': 'Usuario',
  'phoneRecovery.found.email': 'Correo electrónico',
  'phoneRecovery.found.submit': 'Recibir el código',
  'phoneRecovery.sent': 'Código enviado por SMS al {phone}.',
  'phoneRecovery.code': 'Código recibido por SMS',
  'phoneRecovery.verify': 'Verificar',
  'phoneRecovery.resend': 'Reenviar el código',
  'phoneRecovery.resent': 'Código reenviado.',
  'phoneRecovery.restart': 'Cambiar de número',
  'phoneRecovery.working': 'Un momento…',
  'phoneRecovery.error.notFound': 'No se puede recuperar ninguna cuenta con este número.',
  'phoneRecovery.error.mismatch': 'Estos datos no corresponden a esta cuenta.',
  'phoneRecovery.error.exhausted': 'Demasiados intentos. Espera {delay} antes de volver a empezar.',
  'phoneRecovery.error.code': 'Código incorrecto o caducado.',
  'phoneRecovery.error.expired': 'La solicitud ha caducado. Empieza de nuevo.',
  'phoneRecovery.error.rateLimited': 'Demasiados intentos. Inténtalo más tarde.',
  'phoneRecovery.error.offline': 'Sin conexión. Revisa tu red e inténtalo de nuevo.',
  'phoneRecovery.error.failed': 'No ha funcionado. Inténtalo de nuevo.',
  'phoneRecovery.transfer.title': 'Este número pertenece a otra cuenta',
  'phoneRecovery.transfer.body': 'Si es tuyo, demuéstralo por SMS. La otra cuenta ya no tendrá este número para iniciar sesión, y se avisará a su titular.',
  'phoneRecovery.transfer.action': 'Recuperar este número',
  'phoneRecovery.transfer.signIn': 'Es mi cuenta: iniciar sesión',
  'phoneRecovery.transfer.otherNumber': 'Introducir otro número',
  'phoneRecovery.transfer.claim': 'Un número recuperado no puede acompañar a una dirección ya utilizada. Introduce otra dirección.',
  'phoneRecovery.transfer.notMoved': 'Tu cuenta está creada, pero este número no se ha podido recuperar.',
  'phoneRecovery.transfer.addNumber': 'Añadir mi número',
  'phoneRecovery.transfer.continue': 'Continuar',
} as const satisfies PhoneRecoveryCatalog;

export default es;
