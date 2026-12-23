## L'absence d'un proche s'annonce par notification push, jamais par e-mail (#26119)

**Contexte** : `inactivity_alert` (un ami ne s'est pas connecté depuis un moment) est prioritaire. Destinataire hors
ligne, elle partait donc AUSSI par e-mail, et pouvait entrer dans le résumé du soir.

**Décision** : `isPushOnlyNotificationType` (`services/notifications/push-only-types.ts`) nomme les types qui ne partent
jamais par e-mail. Les deux portes d'e-mail la lisent : l'envoi immédiat (`NotificationService`) et le résumé
(`jobs/notification-digest.ts`). La ligne dans l'application et le push ne changent pas. La notification ne consomme pas
non plus le délai minimal entre deux e-mails, qui reste à une autre notification.

**Ce qui ne change pas** : l'e-mail `wellness_check`, adressé à la personne absente ELLE-MÊME, et les autres e-mails.

**Conséquence** : un destinataire sans appareil inscrit au push (navigateur seul, #7306) ne voit l'alerte que dans
l'application.
