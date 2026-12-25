## 2026-12-24 : Un message échu quitte la base, et laisse une copie scellée si le réglage le dit (#26336)

**Statut** : Accepté pour le code et le staging. Garder des copies en PRODUCTION est la décision ouverte #26375.

### Le problème

Au bout de sa durée de vie (#26334), un message n'est plus servi à personne, mais son texte et ses fichiers restaient en clair dans la base et sur le disque. Le porteur demande qu'ils soient conservés plus d'un an, hors de vue, pour qu'une personne harcelée puisse en faire lire une partie à l'administration. Garder la ligne ordinaire aurait laissé chaque lecture oubliée, présente ou future, servir ce que plus personne ne doit voir.

### La décision

1. **Deux passes, qui partent et s'arrêtent ensemble** (`services/messaging/messageLifetimeJobs.ts`). La première annonce la fin, chaque minute. La seconde (`services/evidence/LapsedMessageSettlementService.ts`, toutes les cinq minutes) retire le contenu : texte, traductions, métadonnées, mentions, fichiers. La ligne vide reste : c'est la pierre tombale de `/sync`. `Message.lifetimeSettledAt` dit que c'est fait.
2. **Ce que le message a écrit ailleurs part avec lui** : la question et les votes de son sondage, les adresses de ses liens suivis et qui les a ouvertes. Un lien porté par une autre ligne de la conversation, nommé par son auteur, ou montré par une copie transférée ailleurs reste ouvert.
3. **Deux réglages du serveur, `true` au mot près** (`services/evidence/evidencePolicy.ts`). Un réglage mal écrit garde moins, jamais plus.
   - `LAPSED_MESSAGES_KEPT` : une copie scellée est faite AVANT de vider la ligne, et vit treize mois. Éteint, rien ne reste.
   - `REPORT_EVIDENCE_ENABLED` : un signalement peut joindre des messages.
   - Staging : les deux allumés, comptes de test seulement. Production : les deux éteints.
4. **Un coffre, une seule porte** (`services/evidence/messageVault.ts`). Une copie est un document à part (`SealedMessageCopy`), jamais une ligne `Message`. Le texte, le nom de l'auteur et la clé de chaque fichier forment un bloc scellé par `SECRETS_AT_REST_KEY`, lié à l'auteur, à la date et au message : modifier l'un d'eux en base rend la copie illisible, elle ne peut pas accuser quelqu'un d'autre. `message-vault-single-door-guard.test.ts` refuse tout autre module qui nommerait la table ou le dossier.
5. **Les fichiers sont gardés aussi**, chiffrés par bandes, chacun avec sa clé, sous `<uploads>/.evidence`. Un nom de dossier qui commence par un point n'est servi par aucune route et n'est pas copié vers le stockage objet. Un fichier de plus de 500 Mio, absent ou illisible n'est pas gardé, et la copie le dit.
6. **Ce qui n'a jamais de copie** : une ligne système ; un message éphémère ou à vue unique, qui a promis sa destruction ; un message chiffré de bout en bout, que le serveur ne lit pas et dont le chiffré part aussi ; un message que son auteur ou la modération a supprimé avant l'échéance ; un message dont la personne a mis fin à son compte. Un message FLOUTÉ en a une : le flou cache, il ne promet pas de détruire.
7. **La fin d'un compte ne se lit pas sur `User.deletedAt`.** Une suppression de modération l'écrit aussi, se défait, et garde les messages. Seule une demande de la personne (`AccountDeletionRequest` au bout de sa grâce ou exécutée, compte fermé) emporte ses copies, par la purge du compte et par la passe. Fermer le compte d'un harceleur ne détruit donc aucune preuve.
8. **Un signalement ouvert suspend tout**, dans les deux réglages, qu'il arrive avant ou pendant la copie. Une copie prise par un signalement suit son signalement : ouverte, elle reste ; clos, elle part six mois après.
9. **L'ordre porte la garantie** : la copie, ce que le message a écrit ailleurs, ses fichiers, puis la ligne. Un échec avant les fichiers laisse le message entier ; un fichier qui résiste laisse partir le texte et ramène la passe. Une destruction voulue écrit d'abord l'échéance de la copie, donc ce qui résiste revient à chaque passe.
10. **Sans clé de scellement, rien n'est copié ni détruit** : le message attend entier. Le scellement refuse le repli en clair que `sealSecret` tolère en développement.

### Alternatives rejetées

- *Garder la ligne et la cacher* : l'oubli d'une seule clause servirait un message disparu.
- *Chiffrer la copie avec la clé des messages au repos* : elle ouvre toutes les conversations. Le coffre a la sienne, qu'aucune lecture ordinaire ne tient.
- *Ranger les copies de fichiers comme des pièces jointes* : une clé qu'aucune ligne ne porte est servie, et le ménage des orphelins les emporterait.

### Conséquences et limites

- Avant de livrer : jouer `2026-12-24-message-lifetime-indexes`, puis `2026-12-24-sealed-message-copy-indexes`. La passe demande ses lignes en filtre natif, dans les mots de l'index partiel.
- Perdre ou changer `SECRETS_AT_REST_KEY` rend les copies illisibles pour toujours.
- Une sauvegarde faite avant l'échéance contient encore le message, le temps que vit la sauvegarde.
- `.evidence` n'est que sur le disque de la passerelle : le stockage objet n'en a pas de copie.
- La copie dit quand l'assistant a écrit à la place de la personne : sans cela, elle l'accuserait à tort.
- Une conversation rendue obsolète est purgée au bout de 48 heures (#14691). Les copies de ses messages échus vivent à part, jusqu'à leur date.
- Joindre des messages à un signalement : `2026-12-25-un-signalement-emporte-les-messages-que-la-personne-choisit-26336.md`. Reste à livrer sous #26336 : les lire à deux, l'export et la destruction demandée par l'auteur.
