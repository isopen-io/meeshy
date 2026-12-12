## 2026-12-12 : un appel décroché avant la réponse SDP se TERMINE — il n'est pas manqué

**Statut** : Accepté le 2026-12-12 (#23539), milestone « Un appel vidéo tient en qualité et en
énergie, passe derrière tout pare-feu, et dit sa qualité ». **Le choix entre `ended` et
`rejected` était déclaré DÉCISION PRODUIT par l'issue** : il est tranché ici en `ended`, avec sa
raison, et le porteur peut le retourner sans toucher au reste du lot (une ligne de
`preAnswerPickup.ts`).

**Contexte** : `CallSession.answeredAt` n'est posé qu'à la réponse SDP (`updateCallStatus` →
`active`). `CallService.endCall` rangeait donc TOUTE fin émise avant elle — sans raison explicite —
en `CallStatus.missed` / `CallEndReason.missed`. C'est le classement juste d'une sonnerie que
personne n'a prise ; ce ne l'est pas d'un appel DÉCROCHÉ dont la négociation n'a pas abouti, ce que
produit iOS quand `endCall()` est appelé en `.connecting`. Mesuré : une bulle « Appel audio manqué »
chez LES DEUX parties et un `call:ended {reason: 'missed'}` chez l'appelant, pour un appel que
quelqu'un avait bel et bien pris. Android s'en protégeait en envoyant `reason: 'rejected'` dans
cette fenêtre (#23503) — d'où une divergence de plateforme pour un même geste.

**Ce que l'issue affirmait et qui est mesuré FAUX** : « `handleMissedCall` envoie la notification
“appel manqué” aux appelés, y compris à celui qui vient de raccrocher ».
`unrespondedParticipantUserIds` (`services/calls/unrespondedParticipants.ts`) retire déjà tout
membre dont l'appel porte une ligne `CallParticipant`, quittée ou non : l'appelé qui a décroché
n'était PAS destinataire. Le défaut était le STATUT, et ce qu'il entraîne — la bulle de résumé, le
filtre « manqués » du journal, la raison servie sur `call:ended`. Le fait est désormais gelé par un
témoin, parce que c'est la seule raison pour laquelle ce lot n'a pas à toucher l'éventail.

**Décision** :
1. **Un appel que quelqu'un a décroché n'est manqué par personne.** La preuve du décroché est la
   ligne `CallParticipant` VIVANTE d'un appelé : aucun client n'émet `call:join` à la SONNERIE — le
   web depuis `accept()` et depuis la jointure d'un appel en cours
   (`apps/web/src/lib/calls/engine.ts`), iOS depuis son décroché.
2. **Loi unique et pure** : `preAnswerEndProvesPickup` (`services/calls/preAnswerPickup.ts`), lue
   par `endCall` et par rien d'autre. Elle rend `ended` / `completed`, durée nulle.
3. **La raison dit POURQUOI, le serveur ne décide que du MANQUE.** La loi ne gouverne que la fin
   SANS raison — celle dont le serveur doit deviner le sens. Un refus EXPLICITE
   (`reason: 'rejected'`, les boutons Refuser des trois plateformes, la fenêtre Android de #23503)
   garde son `rejected`.
4. **Trois bornes, chacune protégeant quelque chose de précis** : l'INITIATEUR est exclu (sa ligne
   naît avec l'appel, donc elle ne prouve aucun décroché, et son annulation pendant la sonnerie doit
   rester `missed` — c'est elle que le résumé rend « Appel annulé » par `endedByInitiator`, et elle
   qui déclenche l'« appel manqué » de l'appelé) ; seul le TÊTE-À-TÊTE est visé (dans un groupe,
   `missed` est ce qui porte l'« appel manqué » des invités qui n'ont jamais répondu, et y rendre
   `ended` pour le décroché d'UN appelé priverait TOUS les autres de leur notification) ; la ligne
   doit être VIVANTE (`leftAt` nul).
5. **Rétrocompatible, sans aucune charge nouvelle** : `ended` / `completed` sont les valeurs que ce
   même chemin sert déjà pour un appel décroché, et que les trois clients rendent depuis l'origine.
   Rien n'est ajouté ni retiré du fil.

**Pourquoi `ended` et non `rejected`** : l'appelé a DÉCROCHÉ. « Appel refusé » dirait le contraire
de ce qui s'est passé, et le dirait à l'appelant. Le dépôt porte déjà l'asymétrie qui tranche : un
`rejected` d'un non-initiateur TIENT, un `rejected` de l'initiateur est rabattu — autrement dit,
**c'est le client qui déclare un refus, jamais le serveur qui l'infère.** Un client qui ne dit rien
a raccroché ; la bulle honnête est « Appel audio · 00:00 ».

**Alternatives rejetées** :
- *`rejected`, comme Android (#23503)* : aligne les plateformes mais qualifie de refus un décroché,
  et fait dire au serveur ce que le client n'a pas dit. Android garde son `rejected` parce qu'il
  l'ÉNONCE — ce lot ne le touche pas.
- *Laisser `missed` et filtrer la notification chez l'éventail* : l'éventail l'excluait déjà. Le
  statut est ce que lisent le résumé, le journal et `call:ended` ; corriger en aval n'aurait rien
  corrigé.
- *Poser `CallSession.answeredAt` au `call:join` de l'appelé* : `joinCallAttempt` l'a explicitement
  refusé (« this transition means “it is ringing on their device”, NOT “they answered” ») — et
  l'écrire rendrait la sonnerie invisible au serveur, en plus de donner une durée d'appel qui
  compterait la négociation.
- *Étendre la loi au GROUPE* : priverait d'« appel manqué » tous les invités qui n'ont pas répondu.

**Ce que ce lot ne ferme PAS** :
- **La symétrie** — l'initiateur qui annule APRÈS que l'appelé a décroché laisse encore « manqué » à
  un appelé qui avait pris l'appel. Toucher ce cas déplace la sémantique documentée
  d'`endedByInitiator` (« Appel annulé ») : décision produit à part, **#23558**.
- **`leaveCall` ignore son `endReasonHint` sur la branche pré-réponse** (les deux branches) : une
  perte de connexion pré-réponse, que le web signale par `call:leave {reason: 'connectionLost'}`,
  est persistée `missed` / `missed` au lieu de `failed`. Même famille, autre verbe, **#23559**.
