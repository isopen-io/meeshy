## La durée de vie d'une conversation tait ses messages sans les détruire (2026-12-24, #26334)

**Statut** : Accepté (contrat décidé par le porteur, #26333)

**Contexte** : une conversation peut régler une durée après laquelle ses messages disparaissent pour tous. Meeshy avait déjà une échéance, celle de la FLAMME (`expiresAt`, `ephemeralDuration`), qui se compte par lecteur et DÉTRUIT le contenu. La durée de vie demande l'inverse sur deux points : l'échéance est COMMUNE, et le contenu reste gardé, hors de vue, pour qu'un membre harcelé puisse en faire autoriser la lecture (#26336).

**Décision** :

1. **Un champ à part.** `Conversation.messageLifetimeSeconds` porte le réglage ; `Message.lifetimeSeconds`, `lifetimeStartedAt`, `lifetimeEndsAt` et `lifetimeAnnouncedAt` portent sa trace. `expiresAt` reste la seule échéance que `ExpiredMessagesCleanupService` lit : aucun message n'est détruit pour avoir fini sa vie.
2. **Une loi, un filtre** : `packages/shared/utils/message-lifetime.ts`. Les durées admises sont 1 h, 24 h, 7, 30 et 90 jours.
   - Groupe : l'échéance est posée à l'envoi.
   - Directe : la durée part quand tous les autres membres dont la réception est PARTAGÉE ont reçu. Un fantôme n'est pas attendu ; s'il ne reste personne à attendre, elle part à l'envoi. Jamais reçu : 30 jours après l'envoi.
   - La durée est GRAVÉE sur le message à l'envoi : changer le réglage ne touche que les messages suivants.
3. **La lecture ferme à la seconde, le balayage annonce.** Toute lecture porte `messageLifetimeOpen()` (branches POSITIVES : une clé absente vaut « pas d'échéance », #8309) ou `isWithinMessageLifetime`. Un cliquet (`message-reads-honour-lifetime.test.ts`) refuse la lecture qui écarte les supprimés sans écarter les échus.
4. **Le balayage** (`MessageLifetimeSweepService`, chaque minute) réclame la ligne par une écriture conditionnelle, pose `lifetimeAnnouncedAt` ET `deletedAt`, rend justes l'aperçu et les compteurs, retire les notifications, vide la file hors ligne, puis émet `message:expired`. `deletedAt` est la pierre tombale que `/sync` et toutes les lectures connaissent ; **les deux dates ensemble disent « échu et conservé »**, ce qui le distingue d'une suppression voulue (`deletedAt` seul).
5. **Une promesse de destruction l'emporte.** Flamme et vue unique sont tues à la même seconde, mais sans `deletedAt` : le poser les sortirait du balayage qui les détruit.
6. **Qui règle** : un administrateur en groupe, les DEUX membres en directe (et eux seuls : ni la route souveraine, ni un compte bloqué), personne sur la conversation globale.
7. **Les lignes système suivent la conversation**, avis du réglage compris.

**Alternatives rejetées** :
- *Réutiliser `expiresAt`* : le balayage des flammes détruit ce qu'il trouve, et un ancien client y lit un décompte par lecteur.
- *Ne pas poser `deletedAt`* : chaque lecture oubliée, présente ou future, servirait l'échu indéfiniment ; la pierre tombale borne l'oubli à une minute.
- *Recalculer l'échéance depuis le réglage courant* : raccourcir la durée ferait disparaître d'un coup des messages écrits sous une autre promesse.

**Conséquences** :
- L'index partiel `Message_lifetimeEndsAt_partial_idx` se pose par la migration nommée `2026-12-24-message-lifetime-indexes`, AVANT de livrer la passerelle qui balaie.
- En directe, la disparition d'un message dit à son auteur qu'il a été reçu : c'est la conséquence du départ à la réception, déjà vraie de la flamme.
- Un message échu reste SIGNALABLE, et son contenu, ses pièces et ses traductions restent en base jusqu'au régime de conservation de #26336.
