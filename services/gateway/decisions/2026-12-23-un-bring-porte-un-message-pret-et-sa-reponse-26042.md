## 2026-12-23 : un Bring porte un message prêt, sa réponse aussi, et les deux s'écrivent dans la conversation privée

**Statut** : Accepté le 2026-12-23 (#26042). Remplace la partie Bring de #25268, et les points 4 et 5 de la
décision #26024.

**Contexte** : directives du porteur du 2026-12-23. « Quand on touche "Arrêter" on arrête sans rien » ; « ces
messages sont insérés dans la conversation privée avec l'indicateur bring et pareil pour la réponse reçue ».

**Décision** :
1. **Des identifiants, jamais un texte libre.** Trois messages (`BRING_MESSAGES`), sept réponses
   (`BRING_STOP_REPLIES`), une seule table de phrases (`packages/shared/utils/notification-string-templates-bring.ts`).
2. **Un corps ne refuse jamais le geste.** Une valeur inconnue ou illisible sonne, ou arrête, sans phrase. La réponse
   HTTP rend `message` ou `reply` seulement s'il a été retenu.
3. **Arrêter sans réponse n'annonce rien**, anciens clients compris : seul `bring:stopped` part. Une réponse donne UNE
   notification `wellbeing_answered`, qui ouvre la conversation.
4. **La phrase est un message simple de son auteur**, sous `metadata.kind = "bring"`, par le chemin de la réaction
   d'appel : ni notification de message, ni traducteur, ni agent, ni crédit de jeu. Unique par Bring et par sens
   (`clientMessageId` dérivée). L'écriture est détachée : la sonnerie et l'arrêt ne l'attendent pas.
5. **Rien dans une conversation chiffrée de bout en bout**, ni dans une conversation en clair à côté (même règle que
   la réaction d'appel).
6. **Le silence ne se devine pas.** L'expéditeur tenu dans le silence retrouve son message dans son fil ; la ligne
   naît masquée au destinataire (`UserMessageDeletion`) et n'est remise qu'à l'expéditeur.
7. **L'indicateur vient du serveur seul.** Aucun envoi ne pose de `metadata` brut, un transfert ne la copie pas, et
   une modification la retire (`editedMessageMetadata`). Il est hissé en `bring` sur `lastMessage` et `replyTo`.
8. **`showPreview: false` du destinataire** retire la phrase et son identifiant du push du Bring, qui garde son corps
   d'avant.

**Limites assumées** :
- Dans une conversation chiffrée au repos, la phrase est en clair en base, comme les avis et la réaction d'appel.
- Tenu dans le silence sans conversation privée existante, l'expéditeur ne voit pas son message : en créer une
  l'aurait montrée au destinataire.
- La ligne masquée fait remonter la conversation chez le destinataire aussi, sans message neuf à y lire.
- Deux Brings croisés d'une paire sans conversation peuvent en créer deux, comme à l'acceptation d'une amitié.
