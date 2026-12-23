## 2026-12-23 : un Bring porte un message prêt, sa réponse aussi, et les deux s'écrivent dans la conversation privée

**Statut** : Accepté le 2026-12-23 (#26042). Remplace la partie Bring de #25268, et les points 4 et 5 de la
décision #26024.

**Contexte** : directives du porteur du 2026-12-23. « Quand on touche "Arrêter" on arrête sans rien » ; « ces
messages sont insérés dans la conversation privée avec l'indicateur bring et pareil pour la réponse reçue » ; « ce qui
atterrit dans une conversation directe est encrypted, surtout si la conversation est en E2EE ».

**Décision** :
1. **Des identifiants, jamais un texte libre.** Trois messages (`BRING_MESSAGES`), douze réponses
   (`BRING_STOP_REPLIES`, sept à l'origine, cinq de plus par #26050), une seule table de phrases (`packages/shared/utils/notification-string-templates-bring.ts`).
2. **Un corps ne refuse jamais le geste.** Une valeur inconnue sonne, ou arrête, sans phrase. La réponse HTTP rend
   `message` ou `reply` seulement s'il a été retenu. (Un corps qui n'est pas du JSON était déjà refusé avant ce lot.)
3. **Arrêter sans réponse n'annonce rien**, anciens clients compris : seul `bring:stopped` part. Une réponse donne UNE
   notification `wellbeing_answered`, qui ouvre la conversation.
4. **La phrase est un message simple de son auteur**, sous `metadata.kind = "bring"`, par le chemin de la réaction
   d'appel : ni notification de message, ni traducteur, ni agent, ni crédit de jeu. Unique par Bring et par sens
   (`clientMessageId` dérivée). L'écriture est détachée : la sonnerie et l'arrêt ne l'attendent pas.
5. **Le serveur ne garde aucune phrase en clair là où il ne le doit pas.**
   - *Bout en bout* : il n'apprend pas la réponse. Reçue quand même, elle n'est ni rendue, ni diffusée, ni notifiée ;
     la notification dit « X répond à ton Bring », sans phrase ni identifiant. Aucune bulle n'est écrite, ni ici ni
     dans une conversation en clair à côté. Un régime illisible vaut bout en bout.
   - *Au repos* : la ligne se scelle comme un envoi ordinaire, traductions comprises (`noticeAtRest.ts`), et son
     `metadata` ne redit pas la phrase. Sans clé, rien ne s'écrit et la notification part.
   - Le régime est relu après l'écriture, avant la diffusion : s'il a changé, la ligne est retirée et rien n'est diffusé.
     Il l'est encore avant la notification : devenu bout en bout, inconnu ou illisible, elle part sans phrase ni `reply`.
6. **Un silence ou un blocage ne se devine pas.** La ligne de l'expéditeur tenu dans le silence naît masquée au
   destinataire (`UserMessageDeletion`, `deletedAt` à l'époque) et part par la diffusion ORDINAIRE : mêmes événements,
   même forme, même ordre. **Règle unique (`socketio/maskedReaders.ts`) : l'audience d'un message exclut quiconque
   l'a masqué**, pour toute sortie. Le destinataire ne reçoit ni ses modifications, ni ses réactions, ni sa citation,
   et elle ne ferme pas ses curseurs. **Elle n'écrit rien sur `Conversation`**, ni à sa naissance, ni quand son auteur
   y réagit, l'épingle ou la retire : ni rang, ni compteur, ni `updatedAt`. Ce qu'elle avance chez son auteur vit dans
   `OwnConversationClock` (`services/conversations/ownClock.ts`), une collection à part, lue par `_id` et jamais servie :
   la liste, la recherche et `/sync` n'ont donc rien à corriger chez l'autre. Aucune lecture ne filtre `Message` par la
   relation `userDeletions` (un `$lookup` par document). Un masque illisible retient : la page part sans citation,
   l'aperçu et le rang poussés en direct ne partent vers aucun compte. Sans conversation, il en naît
   une dont l'expéditeur est le créateur et que lui seul voit (`firstMessageSentAt` nul), dans la liste, `/sync` et la
   recherche.
7. **L'indicateur vient du serveur seul.** Aucun envoi ne pose de `metadata` brut, un transfert ne la copie pas, et
   une modification la retire (`editedMessageMetadata`). Il est hissé en `bring` sur `lastMessage` et `replyTo`.
8. **`showPreview: false` du destinataire** retire la phrase et son identifiant du push du Bring, qui garde son corps
   d'avant.
9. **La loi de la paire est relue à la réponse**, puis juste avant d'écrire, de créer ou de notifier. Fermée ou
   illisible : l'arrêt réussit avec la même réponse HTTP, et l'expéditeur n'apprend qu'un arrêt.
10. **L'arrêt rejoué par le même destinataire rend le même succès**, sans seconde annonce, le temps d'une sonnerie.
    Toute autre personne garde `404`.
11. **Une seule conversation naît par paire** : création sous verrou, nouvelle recherche une fois le verrou tenu.
12. **`showPreview: false` de l'expéditeur** : le titre de la réponse est neutre, « va bien » compris.

**Limites connues** :
- L'horloge de l'auteur se lit et s'écrit au mieux : une panne lui rend le rang partagé, jamais à l'autre le sien.
- La ligne masquée n'entre pas dans la file d'une personne hors ligne : son accusé de remise ne vient qu'avec le
  curseur, à un message suivant.
- Le destinataire qui ouvre lui-même le tête-à-tête démarre la conversation silencieuse, comme toute autre ; la ligne
  y reste masquée.
