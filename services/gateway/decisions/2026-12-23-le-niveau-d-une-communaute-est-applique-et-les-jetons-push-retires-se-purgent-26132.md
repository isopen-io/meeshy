## Le niveau de notification d'une communauté est appliqué, et les jetons push retirés se purgent (#26132)

**Contexte** : `UserCommunityPreferences.notificationLevel` et `isMuted` s'enregistraient, mais aucun envoi ne les
lisait. La purge des jetons push existait sans que rien ne la lance.

**Décision, communauté** : dans les conversations d'une communauté (`services/notifications/communityNotificationLevel.ts`),

| réglage | message, réponse, réaction, arrivée, départ | mention |
|---|---|---|
| `all` | notifié | notifiée |
| `mentions`, ou sourdine | tu | notifiée |
| `none` | tu | tue |

Ce qui a le destinataire pour sujet (ajout, retrait, changement de rôle) passe toujours. Le réglage de la conversation
continue de s'appliquer : le plus silencieux des deux gagne. Un réglage illisible laisse tout le monde notifié, comme
pour la sourdine d'une conversation. Une notification ordinaire coûte une lecture indexée de plus par éventail.

**Décision, jetons** : une passe par jour (`jobs/push-token-purge.ts`) efface les jetons RETIRÉS (`isActive: false`)
depuis plus de 90 jours, et en écrit le nombre au journal. L'ancienne fonction, jamais lancée, effaçait aussi des jetons
ACTIFS restés 90 jours sans envoi : un jeton d'appel qui n'a jamais sonné aurait disparu, et le prochain appel n'aurait
pas sonné. Elle est retirée.

**Interrupteur** : `PUSH_TOKEN_PURGE_ENABLED=true` l'arme (défaut en staging). En production elle est désarmée : elle
compte sans effacer, jusqu'au feu vert du porteur et une sauvegarde vérifiée.

**Ce qui ne change pas** : la pastille de messages non lus compte encore les conversations d'une communauté tue.
