import type { AccountRecoveryCatalog } from '@/lib/i18n-account-recovery-catalog';

/** Le mot de passe oublié et sa réinitialisation (#10823) — voir `catalog-account-recovery-fr.ts`. */
const es = {
  'recovery.forgot.lead': 'Recibe un enlace por correo.',
  'recovery.forgot.neverHad': '¿Nunca has tenido contraseña?',
  'recovery.forgot.neverHad.text': 'El mismo enlace te permite crear una.',
  'recovery.reset.newPassword': 'Nueva contraseña',
  'recovery.reset.confirm': 'Confirmar contraseña',
  'recovery.reset.tooShort': 'Contraseña demasiado corta (mín. {min} caracteres)',
  'recovery.reset.mismatch': 'Las contraseñas no coinciden',
  'recovery.reset.strength.veryWeak': 'Demasiado débil',
  'recovery.reset.strength.weak': 'Débil',
  'recovery.reset.strength.medium': 'Media',
  'recovery.reset.strength.good': 'Buena',
  'recovery.reset.strength.strong': 'Fuerte',
  'recovery.reset.strength.excellent': 'Excelente',
  'recovery.reset.submit': 'Guardar contraseña',
  'recovery.reset.submit.busy': 'Guardando…',
  'recovery.reset.invalid.title': 'Enlace no válido o caducado',
  'recovery.reset.invalid.text': 'Solicita un nuevo enlace para elegir tu contraseña.',
  'recovery.reset.invalid.action': 'Solicitar un nuevo enlace',
  'recovery.reset.done.title': 'Contraseña guardada',
  'recovery.reset.code': 'Código de verificación',
  'recovery.reset.code.lead': 'Introduce el código de 6 dígitos de tu aplicación de autenticación.',
  'recovery.reset.error.codeRequired': 'Esta cuenta está protegida: introduce el código de verificación de tu aplicación de autenticación.',
  'recovery.reset.error.codeInvalid': 'Código de verificación incorrecto.',
  'recovery.reset.error.weak': 'Esta contraseña es demasiado fácil de adivinar. Elige una más larga o menos previsible.',
  'recovery.reset.error.reused': 'Ya usaste esta contraseña recientemente. Elige otra.',
  'recovery.reset.error.rateLimited': 'Demasiados intentos. Espera unos minutos antes de volver a intentarlo.',
  'recovery.reset.error.locked': 'Esta cuenta está bloqueada temporalmente. Contacta con el soporte.',
  'recovery.reset.exhausted.title': 'Demasiados códigos incorrectos',
  'recovery.reset.exhausted.text': 'Por seguridad, este enlace se ha desactivado. Solicita uno nuevo.',
  'recovery.account.missing': 'Tu cuenta aún no tiene contraseña. Crea una para continuar.',
  'recovery.account.linkSent': 'Enlace enviado por correo. Vuelve aquí cuando hayas elegido la contraseña.',
} satisfies AccountRecoveryCatalog;

export default es;
