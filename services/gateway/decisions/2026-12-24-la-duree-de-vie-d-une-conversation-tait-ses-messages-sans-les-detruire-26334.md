## La durée de vie d'une conversation tait ses messages sans les détruire (2026-12-24, #26334)

**Statut** : Accepté (contrat décidé par le porteur, #26333)

**Contexte** : une conversation peut régler une durée après laquelle ses messages disparaissent pour tous. Meeshy avait déjà une échéance, celle de la FLAMME (`expiresAt`, `ephemeralDuration`), qui se compte par lecteur et DÉTRUIT le contenu. La durée de vie demande l'inverse sur deux points : l'échéance est COMMUNE, et le contenu reste gardé, hors de vue, pour qu'un membre harcelé puisse en faire autoriser la lecture (#26336).

**Décision** :

1. **Un champ à part.** `Conversation.messageLifetimeSeconds` porte le réglage ; `Message.lifetimeSeconds`, `lifetimeStartedAt`, `lifetimeEndsAt` et `lifetimeAnnouncedAt` portent sa trace. `expiresAt` reste la seule échéance que `ExpiredMessagesCleanupService` lit : aucun message n'est détruit pour avoir fini sa vie.
2. **Une loi, un filtre** : `packages/shared/utils/message-lifetime.ts`. Un réglage accepte tout nombre entier de MINUTES, d'une minute à cinq ans (5 × 365 jours, 157 680 000 s) ; neuf durées sont proposées (`MESSAGE_LIFETIME_PRESETS_SECONDS`).
   - Groupe : l'échéance est posée à l'envoi.
   - Directe : le minuteur part quand tous les autres membres dont la réception est PARTAGÉE ont reçu. Un fantôme n'est pas attendu ; s'il ne reste personne à attendre, il part à l'envoi. Sans réception, il part au plus tard 30 jours après l'envoi : l'échéance gravée d'abord est donc `envoi + 30 jours + durée`, et la réception ne peut que la RAPPROCHER. Un message vit toujours sa durée entière.
   - La durée est GRAVÉE sur le message à l'envoi : changer le réglage ne touche que les messages suivants.
   - Une durée se DIT par `messageLifetimeParts` : ses deux plus grandes unités, en nombres et en unités, `approximate` quand il en reste. Les trois clients rejouent `fixtures/message-lifetime.vectors.json`.
3. **La lecture ferme à la seconde, le balayage annonce.** Toute lecture porte `messageLifetimeOpen()` (branches POSITIVES : une clé absente vaut « pas d'échéance », #8309) ou `isWithinMessageLifetime`. Un cliquet (`message-reads-honour-lifetime.test.ts`) refuse la lecture qui écarte les supprimés sans écarter les échus, et l'étalement opaque posé à côté de la clause : `view=media` portait son propre `AND` et l'écrasait. `withinMessageLifetime` cumule.
4. **Le balayage** (`MessageLifetimeSweepService`, chaque minute) réclame la ligne par une écriture conditionnelle, pose `lifetimeAnnouncedAt` ET `deletedAt`, rend justes l'aperçu et les compteurs, retire les notifications, vide la file hors ligne, puis émet `message:expired`. `deletedAt` est la pierre tombale que `/sync` et toutes les lectures connaissent ; **les deux dates ensemble disent « échu et conservé »**, ce qui le distingue d'une suppression voulue (`deletedAt` seul).
5. **Une promesse de destruction l'emporte.** Flamme et vue unique sont tues à la même seconde, mais sans `deletedAt` : le poser les sortirait du balayage qui les détruit.
6. **Qui règle** : un administrateur en groupe, les DEUX membres en directe (et eux seuls : ni la route souveraine, ni un compte bloqué), personne sur la conversation globale.
7. **Les lignes système suivent la conversation**, avis du réglage compris. L'avis porte la durée en secondes, jamais une explication : ce que Meeshy garde et combien de temps se dit dans les conditions d'utilisation (#26346).
8. **Ce qui annonce le message s'arrête avec lui.** Sa notification prend son échéance, se raccourcit quand le minuteur part, et borne le push chez le transporteur (`push-deadline.ts`).
9. **Aucun minuteur n'est armé sur l'échéance.** À cinq ans, un `setTimeout` dépasse 2 147 483 647 ms et part tout de suite : le serveur balaie, un client borne son attente.
10. **Un réglage qu'on ajuste tient sur UNE ligne du fil** (`services/conversations/repeatedNotice.ts`). Même personne, même avis, rien de plus récent : la ligne déjà écrite change et part en `message:edited` avec `isEdited: false`, à sa place et à son heure. Elle reprend la durée de vie du moment, `null` compris, et reste quand la valeur revient à celle d'avant. Un avis de capture et une ligne née masquée ne coupent pas le regroupement : une seconde ligne dirait à qui ne les voit pas qu'ils existent. `rewriteSystemNotice` sert seule les avis qui se regroupent selon une autre règle (#26335).
11. **L'assistant ne range rien d'une conversation à durée de vie** (#26374). Un résumé, un profil de ton ou un sujet raconte les messages et leur survivrait. Pendant un passage, l'assistant lit ce qui est encore lisible ; ensuite il ne garde ni résumé, ni profil, ni instantané, et son journal ne retient que des mesures. Le réglage est relu APRÈS le passage, donc une durée posée pendant qu'il court compte. Changer le réglage efface ce qui était rangé, et toute lecture de l'analyse se ferme tant qu'une durée est réglée (`services/conversations/conversationAnalysis.ts`). Les sujets que l'assistant a lui-même lancés vivent autant que les messages.

**Alternatives rejetées** :
- *Réutiliser `expiresAt`* : le balayage des flammes détruit ce qu'il trouve, et un ancien client y lit un décompte par lecteur.
- *Ne pas poser `deletedAt`* : chaque lecture oubliée, présente ou future, servirait l'échu indéfiniment ; la pierre tombale borne l'oubli à une minute.
- *Recalculer l'échéance depuis le réglage courant* : raccourcir la durée ferait disparaître d'un coup des messages écrits sous une autre promesse.
- *Plafonner l'échéance d'une directe à 30 jours après l'envoi* : au-delà de 30 jours, un message partirait avant la durée choisie. C'est le DÉPART du minuteur qui est plafonné.

**Conséquences** :
- L'index partiel `Message_lifetimeEndsAt_partial_idx` se pose par la migration nommée `2026-12-24-message-lifetime-indexes`, AVANT de livrer la passerelle qui balaie. Il ne garde que les échéances à ANNONCER, et le balayage les demande en filtre natif (`services/messaging/lapsedMessages.ts`) : Prisma envoie ses filtres sous `$expr`, qui ne prend aucun index partiel (mesuré sur MongoDB 8.0.40, `sweep-on-mongo.test.ts`).
- En directe, la disparition d'un message dit à son auteur qu'il a été reçu : c'est la conséquence du départ à la réception, déjà vraie de la flamme.
- Une enveloppe chiffrée ne survit pas à son message : le relais tait celle d'un message supprimé, échu ou consommé (`E2EEEnvelopeRelay.listFor`), et tout retrait l'efface (`applyMessageRemovalEffects`), contenu gardé ou non. Un appareil resté éteint la recevait encore à son retour. Celle d'un SIGNAL, dont le `messageId` ne désigne aucun message, reste servie.
- La fenêtre de messages que l'assistant garde en cache porte encore le texte d'un message échu, une heure au plus après le dernier message : aucune lecture ne le rend, car chaque ligne y est rejugée sur la base (`services/agent/src/memory/message-window.ts`).
- Un message échu reste SIGNALABLE, et son contenu, ses pièces et ses traductions restent en base jusqu'au régime de conservation de #26336.
