import type { IdentityCatalog } from '@/lib/i18n-identity-catalog';

/** Changer de pseudo, d’adresse ou de numéro — voir `catalog-identity-fr.ts`. */
const es = {
  'identity.username.title': 'Cambiar de usuario',
  'identity.username.new': 'Nuevo usuario',
  'identity.username.rule': 'De {min} a {max} caracteres: letras sin acento, cifras, - y _. Un cambio cada 30 días.',
  'identity.email.title': 'Cambiar de correo',
  'identity.email.new': 'Nuevo correo electrónico',
  'identity.phone.title': 'Cambiar de número',
  'identity.phone.new': 'Nuevo número',
  'identity.phone.hint': 'Con el prefijo del país, por ejemplo +34.',
  'identity.password': 'Contraseña actual',
  'identity.password.forgot': '¿Olvidaste tu contraseña?',
  'identity.send.email': 'Enviar el enlace',
  'identity.send.phone': 'Enviar el código',
  'identity.code': 'Código recibido por SMS',
  'identity.verify': 'Verificar',
  'identity.resend': 'Reenviar',
  'identity.resent': 'Reenviado ahora mismo.',
  'identity.edit': 'Modificar',
  'identity.sent.email': 'Abre el enlace enviado a {value}. Hasta entonces, tu dirección actual sigue vigente.',
  'identity.sent.phone': 'Código enviado al {value}. Hasta entonces, tu número actual sigue vigente.',
  'identity.error.wrongPassword': 'Contraseña incorrecta.',
  'identity.error.unchanged': 'Ya es el tuyo.',
  'identity.error.taken': 'No disponible. Elige otro.',
  'identity.error.domain': 'Este proveedor de correo no se acepta.',
  'identity.error.code': 'Código incorrecto.',
  'identity.error.expired': 'Este código ha caducado. Reenvíalo.',
  'identity.error.noPending': 'Ningún cambio pendiente. Empieza de nuevo.',
  'identity.error.invalid': 'Revisa este campo.',
  'identity.error.signedOut': 'Vuelve a iniciar sesión para continuar.',
  'identity.error.rateLimited': 'Demasiados intentos. Inténtalo más tarde.',
  'identity.error.offline': 'Sin conexión. Revisa tu red e inténtalo de nuevo.',
  'identity.error.unavailable': 'El cambio no se ha completado. Inténtalo de nuevo.',
  'identity.error.nextChange': 'Próximo cambio posible el {date}.',
} as const satisfies IdentityCatalog;

export default es;
