## Une mention demande à UNE SEULE loi si le nommé a droit au texte — et cette loi vit dans l'éventail, pas chez ses transports

**Date** : 2026-11-29 · **Issue** : #20897 · **Statut** : appliqué

### La mesure

Une mention a deux puits, et ils portent la MÊME chaîne : l'événement socket
`mention:created`, vers la room PERSONNELLE du nommé, et la notification push +
e-mail (`notifyNewlyMentioned`), que la NSE pré-enregistre dans la base locale
de l'appareil. Relevé de leurs gardes par destinataire :

| garde | notification | `mention:created` |
|---|---|---|
| plancher d'historique (`blockedReaderKeys`) | oui | oui |
| `readership.kind === 'unknown'` ⇒ rien | oui | oui |
| auto-mention | — | oui |
| appartenance VIVANTE (#20100 bis) | oui | non |
| demande de message en attente (#14107, #17074) | oui | **1 transport sur 4** |
| lien de partage MORT (#20896) | **non** | **non** |

La ligne « 1 transport sur 4 » est la trouvaille du relevé.
`withoutPendingMessageRequests` n'était enroulée autour des ids de
`mention:created` qu'à `MessageHandler.ts`. Les trois routes REST d'édition —
`messages-advanced-edit.ts` (deux sites) et `messages-writes.ts` — passaient
`editedMentions.newlyMentionedUserIds` **nu**, dont `PUT /messages/:messageId`,
que le dépôt nomme lui-même « la route que le client iOS emploie réellement pour
éditer ». Un inconnu dont la demande n'est pas acceptée recevait donc le texte
édité dès que l'éditeur passait par REST — exactement ce que #17074 avait fermé
sur la notification, rejoué un canal plus loin.

Et la dernière ligne vaut des deux côtés : un inscrit entré par un lien ÉCHU
recevait le texte intégral d'un message d'avant son arrivée dès qu'une édition
l'y nommait, pendant que `GET …/messages` et `/sync` le lui refusent. Scénario
mesuré par l'audit adversarial de #20855 (constat 1).

### La décision

**La loi vit dans l'éventail, et le TYPE la rend obligatoire.**
`MentionCreatedParams.prisma` est REQUIS : un cinquième transport d'édition qui
l'oublie ne compile pas. C'est la distinction que `fileReaderAdmission` tient
pour ses propres appelants — gardé par le type, ou gardé par un témoin — et ici
elle tombe du bon côté, donc il n'y a aucune liste de sites à tenir à jour.
L'enroulage de `MessageHandler` est retiré : le garder serait une lecture de
plus pour le même verdict, et deux expressions d'une règle divergent au premier
cycle qui en touche une.

**Les deux puits consomment `withheldMentionRecipients`**
(`services/messaging/mentionRecipients.ts`), qui juge la mort du lien par
`withoutDeadShareLinks` — la loi de #20896, pas une troisième formulation — et
la demande en attente par `pendingRequestUserIds`. Le puits de notification n'y
gagne qu'une COLONNE : sa lecture des participants existait déjà, et
`MENTION_RECIPIENT_SELECT` lui ajoute l'identifiant de ligne et le lien
d'entrée. Le puits socket n'avait aucune lecture : la sienne est bornée aux
seuls NOMMÉS (`MAX_MENTIONS_PER_MESSAGE` borne l'autre côté), donc elle ne
dépend pas de la taille du fil — et elle passe par `scanLiveParticipants`, le
site UNIQUE de la borne, de la sonde `cap + 1` et du verdict de complétude
(#20020), son rétrécissement voyageant sous un `AND` pour ne pouvoir écraser ni
`isActive` ni l'`OR` de `bannedAt`. Le premier jet écrivait un `findMany` à la
main : le cliquet du balayage l'a relevé, et il avait raison — une lecture
tronquée pourrait faire disparaître la ligne au lien mort et ADMETTRE, le seul
sens où ce défaut coûte quelque chose. Une troncature rend donc `null`, donc
rien.

**La loi juge des LIGNES, et la question porte sur une PERSONNE.** Le schéma
autorise plusieurs participations d'un même `User.id` dans une conversation (clé
unique `(conversationId, userId, sessionTokenHash)`), donc une personne peut
porter à la fois une ligne entrée par un lien ÉCHU et une appartenance pleine.
`withheldMentionRecipients` admet dès qu'UNE ligne admet et ne retient que
lorsqu'AUCUNE ne le fait : retenir sur « une de ses lignes n'est pas admise »
lui retirerait sa mention à cause d'une ligne qu'elle n'utilise plus, soit un
fail-closed sur le chemin NOMINAL — la forme de défaut que ce dépôt paie le plus
cher. Les deux sens ont leur témoin.

**Ce que la mort d'un lien retient VRAIMENT ici, et c'est écrit pour que
personne ne lise « les quatre ».** Un `@` désigne un `User.id`, donc tout nommé
est un INSCRIT — et la loi des quatre morts ne retire l'inscrit entré par lien
que sur l'ÉCHÉANCE (décision #20896 (2) : fermeture, suppression et révocation
différée ne valent que pour les porteurs SANS COMPTE). Ce lot ferme donc UNE
mort sur quatre pour cette population, et c'est la bonne : c'est celle que
l'audit avait mesurée. L'intérêt de passer par la loi partagée plutôt que par un
test d'échéance local est que si #20908 tranche un jour que l'inscrit suit les
trois autres morts, les deux puits en héritent sans qu'on y revienne.

### Ce que ce lot ne fait PAS, et pourquoi

Deux lignes du tableau sont des **décisions produit**, pas des omissions.

1. **L'appartenance vivante sur le socket.** L'imposer rendrait la mention d'un
   NON-MEMBRE en conversation publique entièrement inerte :
   `validateMentionPermissions` l'autorise explicitement en portée `directory`
   (`public`, `global`, `broadcast`, « tout compte existant », #7852) et la
   notification l'exclut déjà (#20100 bis), donc la mention n'aurait plus aucun
   effet. Ce n'est pas une fuite — le contenu est celui d'une conversation
   publique. La question est « à quoi sert d'autoriser cette mention ? », et
   elle appartient au porteur — c'est #20962, qui mesure au passage que le
   régime actuel laisse le non-membre apprendre sa mention **seulement s'il est
   connecté** : hors ligne, aucune bannière, aucun e-mail, et rien ne rattrape.
   Un témoin gèle ce régime, pour qu'un lot qui le retourne le fasse exprès.
2. **Le compte supprimé ou désactivé sur le socket** (#18910) — et celui-là
   n'est PAS une décision ouverte : il est MESURÉ inerte. La première rédaction
   de cette décision le rangeait en question de produit (« la désactivation
   coupe-t-elle les sockets ? »), ce qui était une question, pas une mesure.
   Elle a une réponse : `revokeDeletedAccountSessions` et
   `deactivatedUserSessionRevoker` (`routes/admin/users.ts`) appellent tous deux
   `disconnectRevokedSessions`, qui coupe TOUTES les sockets de l'utilisateur.
   Un compte parti n'a donc aucune socket dans sa room personnelle, et y émettre
   ne sert personne. La garde manque au socket et n'y change rien ; l'écrire
   serait une garde sans effet, ce qui est précisément ce que ce dépôt refuse
   d'appeler une garde. Aucune issue, parce qu'il n'y a rien à décider.

### La preuve

`src/services/messaging/__tests__/mentionRecipients.test.ts` (la loi, 7
témoins), `src/socketio/__tests__/emitMentionCreated.recipients.test.ts` (le
puits socket, 7 témoins dont la borne de la lecture),
`src/__tests__/unit/services/messaging/mentionNotificationDeadLink.test.ts` (le
puits notification, 3 témoins dont un de PROJECTION qui assert sur la REQUÊTE —
un double Prisma rend ce qu'on lui dit quel que soit son `select`).

Chaque garde a été NEUTRALISÉE pour vérifier que son témoin tombe : la loi du
lien, la demande en attente, et la colonne `shareLinkId` de la projection.
