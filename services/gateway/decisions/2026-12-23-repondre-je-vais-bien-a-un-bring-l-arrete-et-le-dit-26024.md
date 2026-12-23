## 2026-12-23 : répondre « Je vais bien » à un Bring l'arrête et le dit, dans l'arrêt lui-même

**Statut** : Accepté le 2026-12-23 (#26024, écran iPhone #26023). Points 4 et 5 remplacés le même jour par
[#26042](2026-12-23-un-bring-porte-un-message-pret-et-sa-reponse-26042.md) : une valeur inconnue arrête sans réponse, et
l'arrêt simple n'annonce plus rien.

**Contexte** : la personne qu'un Bring fait sonner n'avait qu'un geste, arrêter. Depuis #25268 cet arrêt
prévient déjà celui qui sonne (« Mina va bien »), mais rien ne disait qu'elle l'avait voulu dire.

**Décision** :
1. **La réponse voyage avec l'arrêt.** `DELETE /bring/:bringId` accepte `{ "reply": "ok" }`, optionnel ;
   `bring:stopped` et le push `bring_stopped` portent `reply: "ok"`, absent sinon. `reason` ne change pas.
   Pas de route ni d'événement à part : l'arrêt est déjà annoncé une seule fois (la phase départage deux
   appareils, #23366), la réponse en hérite.
2. **Seul le destinataire répond.** Un `reply` de l'expéditeur est accepté et ignoré : son geste reste une
   annulation, à l'octet près, qu'il soit ou non tenu dans le silence d'un blocage.
3. **Un blocage ne répond jamais.** Seul l'arrêt ordinaire du destinataire porte la réponse. Après un blocage,
   celui qui a bloqué lit 404 et l'expéditeur ne reçoit rien, comme pour un Bring auquel personne ne touche.
4. **Une valeur inconnue rend 400, avant toute lecture du Bring** : le refus ne dit rien de son état, et le
   Bring reste arrêtable sans corps. À la lecture, `@meeshy/shared` rend une réponse inconnue absente : une
   valeur ajoutée plus tard ne fera pas manquer un arrêt à un client d'aujourd'hui.
5. **Une seule notification.** Celle de #25268 garde son titre ; son corps dit « C'est sa réponse à ton Bring »
   au lieu de « Ton Bring a été arrêté ». L'arrêt simple garde son effet actuel.

**Limite assumée** : si un appareil arrête et qu'un autre répond au même instant, le premier arrivé décide. La
réponse perdue n'est pas annoncée à part ; l'expéditeur lit quand même « Mina va bien ».
