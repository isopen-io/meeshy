## 2026-12-25 : Un signalement emporte les messages que la personne choisit (#26336, #19351)

**Statut** : Accepté pour le code et le staging. En production, `REPORT_EVIDENCE_ENABLED` reste éteint (#26375).

### Le problème

Un signalement ne portait qu'un identifiant et une raison. La modération relisait l'original s'il existait encore : son auteur pouvait le supprimer avant l'examen, la durée de vie le faisait disparaître, et un message chiffré de bout en bout ne se lisait pas. Une personne harcelée doit pouvoir remettre ce qu'elle a reçu, et seulement ce qu'elle choisit.

### La décision

1. **Trois façons de joindre, dans `POST /reports`** : `attachedMessageIds` (cinquante au plus), `attachedPeriod` (une conversation, et 24 heures, 7 jours, 30 jours ou un an ; les deux cents plus récents) et `declaredMessages` (le texte recopié d'un message de bout en bout, cinquante au plus). Le message signalé est toujours gardé, même sans rien joindre.
2. **Un message se joint à trois conditions** (`services/evidence/reportEvidence.ts`) : la personne l'a LU (`readingWindowOf`, #26373) ; il vient d'elle ou de qui elle met en cause (de n'importe qui quand elle signale la conversation) ; personne ne l'a retiré. Un message échu, ou tu avec sa conversation rendue obsolète, n'a été retiré par personne : il se joint, depuis sa ligne ou depuis sa copie du coffre.
3. **Ce qui ne remplit pas ces conditions est laissé de côté, sans le dire.** L'accusé rend `attachedMessages`, le nombre de messages tenus. #19351 demandait un refus `400` : nommer la pièce refusée ferait de la porte un oracle, et un seul identifiant périmé ferait perdre le signalement entier.
4. **Le signalement s'écrit d'abord, ses copies ensuite.** Rien de ce qui touche une pièce ne défait un signalement : ni une clé absente, ni un fichier illisible, ni un budget épuisé. Une copie sans signalement est donc celle d'un signalement supprimé, et le ménage la détruit sans attendre.
5. **Jamais joint** : une ligne système ; un message éphémère, à vue unique, ou dont un fichier l'est (il a promis sa destruction) ; un message supprimé par son auteur ou par la modération. Un message FLOUTÉ se joint.
6. **Un texte recopié est gardé comme NON PROUVÉ** (`proven: false`), et seulement pour un message que le serveur ne lit pas. Pour tout autre, c'est le texte de la base qui est gardé, jamais celui qu'on envoie. La preuve cryptographique est #26337.
7. **Des bornes, jamais un refus** : trois cents copies par signalement, cent mébioctets de fichiers par envoi, mille copies et cinq cents mébioctets par jour et par personne (`services/evidence/reportEvidenceBudget.ts`). Au-delà, un fichier est décrit sans être gardé. Un second envoi sur le même signalement ouvert le complète.
8. **Un identifiant se garde en minuscules.** « Ce message est-il signalé ? » se demande par égalité : écrit en majuscules, le même identifiant n'aurait pas retenu le message à sa fin.
9. **Une application lit `GET /reports/capabilities` avant de proposer d'en joindre.** `attachedMessages: null` : elle ne propose rien.

### Alternatives rejetées

- *Copier puis écrire le signalement* : une panne entre les deux perdrait le signalement, ou laisserait des copies que rien ne réclame.
- *Lire la conversation autour du message signalé sans qu'on l'ait demandé* : la personne choisit ce qu'elle remet.
- *Prendre le texte envoyé quand le serveur a l'original* : n'importe qui accuserait n'importe qui.

### Conséquences et limites

- La personne signalée n'apprend rien : aucun événement, aucune notification.
- Un message que la personne a masqué pour elle-même se joint : elle l'a lu.
- Le nombre rendu dit à la personne combien de SES messages choisis existent encore dans sa fenêtre. Elle les a tous lus.
- Un invité dont l'accès est fini ne joint rien, puisqu'il ne signale plus (#26373).
- Reste à livrer sous #26336 : la lecture à deux par l'administration, l'export, la destruction demandée par l'auteur, l'option dans les applications.
