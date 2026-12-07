## La purge d'un compte annonce chaque message retiré, mais la ligne de liste et la pastille UNE fois par conversation, après l'anonymisation de tout (2026-12-07, #19575)

**Statut** : Accepté

**Contexte** : l'audit adversarial de #19575 a mesuré, sur une base simulée, que l'annonce message par message (`broadcastMessageMutation`) servait, pendant la boucle, le texte des messages du compte purgé PAS ENCORE anonymisés : la passe d'aperçu relit le dernier message non supprimé, qui est le message suivant du même compte. Chaque appareil connecté recevait donc, dans `conversation:updated`, le texte (et la position) d'un message que le serveur allait détruire une seconde plus tard — le défaut de #19575 recréé par son propre correctif. Le même chemin coûtait une relecture des participants et un recompte de pastille PAR message (600 charges et 300 recomptes pour 300 messages d'une conversation à deux). Et le budget de rejeu hors ligne valait par COMPTE, alors que le balayage purge tous les comptes échus dans la même passe.

**Décision** :
1. `message:deleted` reste par message (room, et file hors ligne dans le budget). La ligne de liste (`emitConversationPreviewUpdate`) et la pastille (`emitUnreadCountsToRecipients`) ne partent plus qu'UNE fois par conversation touchée, après l'anonymisation de tous les messages ET la réécriture du nom affiché. `broadcastMessageMutation` reçoit `deferListRefresh` (famille `deleted` seulement) ; la purge ne garde en mémoire que des ids (conversation → `Participant.id`), jamais le contenu capturé.
2. Le budget de rejeu (`DELETED_ACCOUNT_OFFLINE_REPLAY_BUDGET`, 100, soit un cinquième de `DELIVERY_QUEUE_MAX_PER_USER`) est tenu PAR BALAYAGE (`createOfflineReplayBudget`, `services/messaging/deletedAccountReplayBudget.ts`), créé par `processAccountDeletionRequests` et passé à chaque purge. Il borne ainsi chaque destinataire, tous comptes et tous fils confondus.
3. Les messages budgétés se choisissent en UNE lecture triée par date par compte ; les fournées ne trient plus (plus de tri bloquant par fournée).

**Amendement du critère 1 de #19575** : « un appareil hors ligne pendant la purge retrouve le fil sans le message » n'est tenu que pour les messages budgétés (les 100 plus récents du balayage) ; au-delà, seul le direct part. Pourquoi : la file est bornée à 500 et évincer les vrais `message:new` d'un destinataire pour corriger un cache serait corriger en vidant un autre. #19575 NE se ferme PAS sur ce lot : le rattrapage du reste (relecture des conversations touchées au drain) est l'objet de #22614.

**Alternatives rejetées** : relever le budget (rouvre l'éviction de la file) ; une file par conversation sans budget (même éviction) ; annoncer la liste message par message après réécriture du contenu en mémoire (coût inchangé, et du contenu capturé en mémoire).

**Suites** : #22614 (rattrapage hors ligne), #22615 (audience du direct hors plancher d'historique, préexistant), #22616 (messages déjà supprimés encore en clair, préexistant), #22617 (plan de requête des fournées).
