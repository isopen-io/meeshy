## 2026-12-23 : un message envoyé par l'app nomme le Bring qu'il porte ou auquel il répond

**Statut** : Accepté le 2026-12-23 (#26050). Complète la décision #26042.

**Contexte** : directives du porteur du 2026-12-23. Répondre à un Bring en écrivant, librement ; et « ce qui atterrit
dans une conversation directe est encrypted, surtout si la conversation est en E2EE ». Chiffrée de bout en bout, la
phrase ne peut venir que de l'app.

**Décision** :
1. **Deux champs facultatifs sur l'envoi ordinaire**, REST, `message:send` et `message:send-with-attachments` :
   `bringSent` (la bulle de qui a fait sonner) et `bringReplyTo` (la réponse de qui l'a reçu). Valeur : le `bringId`.
2. **Le client nomme, le serveur juge** (`services/bring/bringSendLink.ts`). L'indicateur
   `metadata { kind: "bring", bringId, direction }`, sans phrase, se pose si l'auteur est le bon, si la conversation
   est le tête-à-tête des deux, si ce Bring a sonné il y a moins de 12 minutes (120 s de sonnerie, 10 min pour
   écrire), et si aucun message ne porte déjà ce sens. Sinon le message part sans lui, sans erreur ni motif.
3. **Une place par Bring et par sens, commune à l'app et à la passerelle.** Le premier arrivé la prend ; un rejeu du
   même `clientMessageId` garde la sienne ; une écriture qui échoue la rend, si c'est elle qui l'avait prise. Sans
   `clientMessageId`, deux envois ne se distinguent pas : le Bring nommé est ignoré.
4. **Une seule notification.** La bulle de départ n'en a pas : la sonnerie a prévenu. La réponse a celle du message
   ordinaire ; de bout en bout, « X répond à ton Bring », sans contenu, la remplace.
5. **Un blocage ne se devine ni au Bring, ni à sa bulle.** Cela ne vaut pas pour la conversation : tout autre message y
   reste refusé, comme sans Bring. Le Bring d'une personne tenue dans le silence réussit ; refuser sa bulle dirait le
   blocage. Elle passe donc la porte, une seule fois par Bring, et naît masquée à l'autre : ni enveloppe, ni
   événement, ni rang, ni compteur chez lui, et rien dans la réponse HTTP ne le dit. Le masque voyage en mémoire sous
   un symbole (`writtenHiddenFrom`), qui n'entre dans aucun JSON.
6. **Qui a seulement coupé les Bring, sans blocage, reçoit la bulle.** L'expéditeur l'a écrite librement : elle ne se
   perd pas. Rien n'a sonné, donc elle se notifie comme un message ordinaire. Elle garde son indicateur : la réponse à
   l'expéditeur ne change pas, et ne dit pas le réglage. Seul un blocage la fait naître masquée. La phrase prête que la
   passerelle écrit elle-même (#26042) reste masquée dans les deux cas : elle ne vaut que comme texte de la sonnerie.
7. **Le refus du texte en clair ne bouge pas** : l'indicateur ne porte aucun contenu.

**Compatibilité** : un ancien serveur ignore les deux champs (Zod retire les clés inconnues) ; un ancien client ne les
envoie pas, et rien ne change pour lui. Aucune migration.

**Limites connues** :
- Le lien vit dans le cache : s'il est illisible, le message part sans indicateur, et la bulle d'une personne bloquée
  est refusée comme tout autre envoi.
- Au-delà de 12 minutes, la bulle d'une personne bloquée, restée en file hors ligne sans jamais être partie, est
  refusée aussi. Déjà partie et rejouée, elle ne l'est pas : sa place se retient sept jours, avec
  son envoi, sa conversation et son auteur.
