import { INACTIVITY_ALERT_NOTIFICATION_TYPE } from '@meeshy/shared/types/inactivity-check';

/**
 * Les notifications qui ne partent JAMAIS par e-mail (directive porteur du 2026-12-23, #26119) : ni l'e-mail
 * immédiat d'une notification prioritaire, ni l'e-mail récapitulatif du soir à elles seules. La ligne in-app,
 * l'événement socket et le push ne changent pas. Site UNIQUE de la liste.
 */
const PUSH_ONLY_NOTIFICATION_TYPES: ReadonlySet<string> = new Set<string>([INACTIVITY_ALERT_NOTIFICATION_TYPE]);

export const isPushOnlyNotificationType = (type: string): boolean => PUSH_ONLY_NOTIFICATION_TYPES.has(type);
