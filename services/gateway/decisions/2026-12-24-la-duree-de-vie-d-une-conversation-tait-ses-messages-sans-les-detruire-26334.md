## La durée de vie d'une conversation tait ses messages sans les détruire (2026-12-24, #26334)

**Statut** : Accepté (contrat décidé par le porteur, #26333)

**Contexte** : une conversation peut régler une durée après laquelle ses messages disparaissent pour tous. Meeshy avait déjà une échéance, celle de la FLAMME (`expiresAt`, `ephemeralDuration`), qui se compte par lecteur et DÉTRUIT le contenu. La durée de vie demande l'inverse sur deux points : l'échéance est COMMUNE, et le contenu reste gardé, hors de vue, pour qu'un membre harcelé puisse en faire autoriser la lecture (#26336).

**Décision** :

1. **Un champ à part.** `Conversation.messageLifetimeSeconds` porte le réglage ; `Message.lifetimeSeconds`, `lifetimeStartedAt`, `lifetimeEndsAt` et `lifetimeAnnouncedAt` portent sa trace. `expiresAt` reste la seule échéance que `ExpiredMessagesCleanupService` lit : aucun message n'est détruit pour avoir fini sa vie.
2. **Une loi, un filtre** : `packages/shared/utils/message-lifetime.ts`. Un réglage accepte tout nombre entier de MINUTES, d'une minute à cinq ans (5 × 365 jours, 157 680 000 s) ; neuf durées sont proposées (`MESSAGE_LIFETIME_PRESETS_SECONDS`).
   - Groupe : l'échéance est posée à l'envoi.
   - Directe : le minuteur part quand tous les autres membres dont la réception est PARTAGÉE ont reçu. Un fantôme n'est pas attendu ; s'il ne reste personne à attendre, il part à l'envoi. Sans réception, il part au plus tard 30 jours après l'envoi : l'échéance gravée d'abord est donc `envoi + 30 jours + durée`, et la réception ne peut que la RAPPROCHER. Un message vit toujours sa durée entière.
   - Qui est fantôme se lit par la loi des accusés, celle des coches : entre deux Sang, un fantôme est attendu comme un autre. Un réglage ou un lien ILLISIBLE ne dit rien : on attend.
   - Un membre qui devient fantôme n'est plus attendu, et le minuteur de ses messages en attente part de la BASCULE, jamais de l'envoi. Retirer un lien de Sang ne réarme rien : le plafond de 30 jours joue.
   - Seule une ligne REMISE à l'appareil part. L'accusé de réception couvre une plage entière ; une page n'en rend qu'une partie, et n'arme que celle-là, même déjà accusée. `GET /sync` n'accuse rien, donc n'arme rien.
   - La durée est GRAVÉE sur le message à l'envoi : changer le réglage ne touche que les messages suivants.
   - Une durée se DIT par `messageLifetimeParts` : ses deux plus grandes unités, en nombres et en unités, `approximate` quand il en reste. Les trois clients rejouent `fixtures/message-lifetime.vectors.json`.
3. **La lecture ferme à la seconde, le balayage annonce.** Toute lecture porte `messageLifetimeOpen()` (branches POSITIVES : une clé absente vaut « pas d'échéance », #8309) ou `isWithinMessageLifetime`. Un cliquet (`message-reads-honour-lifetime.test.ts`) refuse la lecture qui écarte les supprimés sans écarter les échus, et l'étalement opaque posé à côté de la clause : `view=media` portait son propre `AND` et l'écrasait. `withinMessageLifetime` cumule.
4. **Le balayage** (`MessageLifetimeSweepService`, chaque minute) réclame la ligne par une écriture conditionnelle, qui relit l'échéance : un avis prolongé depuis le relevé reste. Elle pose `lifetimeAnnouncedAt` ET `deletedAt`, à l'heure de CETTE fermeture et non à celle du début de la passe, sinon un appareil synchronisé entre-temps ne recevrait jamais la pierre tombale. Puis elle rend justes l'aperçu et les compteurs, retire les notifications, vide la file hors ligne et émet `message:expired`.
   - **« Échu et conservé » = `lifetimeAnnouncedAt` posé ET `deletedAt` posé par la MÊME écriture**, donc deux dates égales. C'est ce que la conservation (#26336) lit.
   - Une suppression voulue porte `deletedAt` seul : un message supprimé n'est jamais marqué échu, et l'index du balayage l'écarte. Une flamme ou une vue unique annoncée puis détruite porte deux dates différentes : rien n'en est conservé.
5. **Une promesse de destruction l'emporte.** Flamme et vue unique sont tues à la même seconde, mais sans `deletedAt` : le poser les sortirait du balayage qui les détruit.
6. **Qui règle** : un administrateur en groupe, les DEUX membres en directe (et eux seuls : ni la route souveraine, ni un compte bloqué), personne sur la conversation globale. Dans tous les cas un membre VIVANT : un administrateur banni dont la ligne reste active est refusé.
7. **Les lignes système suivent la conversation**, avis du réglage compris. L'avis porte la durée en secondes, jamais une explication : ce que Meeshy garde et combien de temps se dit dans les conditions d'utilisation (#26346).
   - **Un appel vit d'abord.** Sa bulle ne porte aucune échéance tant qu'il dure ; la durée se grave avec son résumé, quel que soit celui qui l'écrit. Un enregistrement rattaché regrave la ligne : il se lit une durée entière. Rattaché à une bulle échue ou supprimée, il est refusé (`404 CALL_BUBBLE_GONE`) et son dépôt effacé : personne ne pourrait l'ouvrir.
8. **Ce qui annonce le message s'arrête avec lui.** Sa notification prend son échéance, se raccourcit quand le minuteur part, et borne le push chez le transporteur (`push-deadline.ts`).
9. **Aucun minuteur n'est armé sur l'échéance.** À cinq ans, un `setTimeout` dépasse 2 147 483 647 ms et part tout de suite : le serveur balaie, un client borne son attente.
10. **Un réglage qu'on ajuste tient sur UNE ligne du fil** (`services/conversations/repeatedNotice.ts`). Même personne, même avis, rien de plus récent : la ligne déjà écrite change et part en `message:edited` avec `isEdited: false`, à sa place et à son heure. Elle reprend la durée de vie du moment, `null` compris, et reste quand la valeur revient à celle d'avant. Un avis de capture et une ligne née masquée ne coupent pas le regroupement : une seconde ligne dirait à qui ne les voit pas qu'ils existent. `rewriteSystemNotice` sert seule les avis qui se regroupent selon une autre règle (#26335).
    - En directe, une ligne réécrite ATTEND de nouveau : elle repart quand un appareil en ligne la reçoit, sinon à la page qui la rend.
11. **L'échéance ne dit jamais plus que l'accusé de réception** (`services/messaging/lifetimeDeadlineView.ts`). En directe, l'échéance moins la durée date la réception de l'autre, et un décompte qui part tout de suite dit qu'il est fantôme. L'auteur ne la lit donc que si la réception de chaque autre membre lui est servie ; sinon `lifetimeEndsAt: null`, comme pendant l'attente, et `message:expired` ou `/sync` retire le message. Le destinataire lit toujours la sienne. En groupe elle ne dit que l'heure de l'envoi.
    - La règle vaut pour chaque porte : lectures, réponses d'envoi et de modification, `message:new` de l'auteur, notification d'une réaction. Une charge de ROOM ne distingue pas l'auteur : elle porte ce que lui a le droit de lire. Illisible ⇒ `null`.
    - Une ligne SYSTÈME ne dit sa durée qu'avec son échéance : seule, un client la compterait depuis la version d'avant et la retirerait trop tôt.
    - Une citation ne porte ni durée ni échéance. La sienne n'intéresse que le message cité.
    - Le départ du minuteur n'avance pas `updatedAt` : servie par `/sync`, cette date dirait la réception. L'auteur apprend l'échéance quand il relit la page, comme l'accusé.

**Alternatives rejetées** :
- *Réutiliser `expiresAt`* : le balayage des flammes détruit ce qu'il trouve, et un ancien client y lit un décompte par lecteur.
- *Ne pas poser `deletedAt`* : chaque lecture oubliée, présente ou future, servirait l'échu indéfiniment ; la pierre tombale borne l'oubli à une minute.
- *Recalculer l'échéance depuis le réglage courant* : raccourcir la durée ferait disparaître d'un coup des messages écrits sous une autre promesse.
- *Plafonner l'échéance d'une directe à 30 jours après l'envoi* : au-delà de 30 jours, un message partirait avant la durée choisie. C'est le DÉPART du minuteur qui est plafonné.

**Conséquences** :
- L'index partiel `Message_lifetimeEndsAt_partial_idx` se pose par la migration nommée `2026-12-24-message-lifetime-indexes`, AVANT de livrer la passerelle qui balaie. Il ne garde que les échéances à ANNONCER, et le balayage les demande en filtre natif (`services/messaging/lapsedMessages.ts`) : Prisma envoie ses filtres sous `$expr`, qui ne prend aucun index partiel (mesuré sur MongoDB 8.0.40, `sweep-on-mongo.test.ts`).
- En directe, un message qui disparaît avant `envoi + 30 jours + durée` dit à son auteur que le minuteur était parti : le pair a reçu, ou n'était pas attendu. Rien ne lui dit lequel.
- Limites connues : un arrêt du serveur entre la réclamation d'une ligne et ses effets perd l'annonce et le retrait des notifications (500 lignes par minute, l'une après l'autre) ; une flamme échue n'a pas de pierre tombale avant sa destruction ; le rejeu d'un envoi après l'échéance rend le contenu à son auteur ; les réglages de confidentialité se gardent cinq minutes par processus, donc à deux passerelles une bascule récente peut ne pas être vue ; un avis de capture en directe n'est pas armé à sa remise, ses 24 heures le bornent.
- Un message échu reste SIGNALABLE, et son contenu, ses pièces et ses traductions restent en base jusqu'au régime de conservation de #26336.
