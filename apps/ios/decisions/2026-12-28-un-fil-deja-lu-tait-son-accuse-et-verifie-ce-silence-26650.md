## 2026-12-28 : Un fil déjà lu tait son accusé, et vérifie ce silence (#26650)

**Contexte.** Rouvrir un fil déjà lu renvoyait le même accusé de lecture à chaque fois, et la passerelle le diffusait. L'app retient désormais les accusés que la passerelle a acceptés (`ConfirmedReadReceipts`) et ne les redit pas. Se taire à tort coûte plus cher qu'un accusé de trop : le fil reste non lu sur les autres appareils, et plus rien ne le solde.

**Décision.**
- Le premier compte de non-lus servi depuis l'ouverture juge le silence. La passerelle l'envoie à chaque jonction, celle de production aussi. Non nul : l'accusé tu part, une fois. S'il arrive avant le premier message vu, l'app oublie ce qu'elle tenait pour reçu, et le premier accusé part. Les comptes suivants ne jugent rien : un message neuf a son propre accusé, et « marquer non lu » sur un autre appareil pendant que le fil est affiché ici reste ce que la personne a voulu.
- Une ligne servie non lue que la lecture locale ramène à zéro est signalée avant d'être effacée (`ConversationSyncEngine.servedUnreadObserver`). L'app oublie alors l'accusé qu'elle tenait pour reçu.
- Hors ligne, l'accusé entre toujours dans la file. Rien ne peut confirmer le silence, et la requête qui solde les notifications du fil vient d'échouer. La file n'en garde qu'un par fil.
- La mémoire des accusés vit dans les préférences de l'app. Elle ne contient que des identifiants et des codes de langue, que la table des messages garde déjà en colonnes lisibles. La chiffrer seule ne cacherait rien de plus. La déconnexion la vide avec les messages.

**Écarté.** Comparer le curseur servi (`lastReadMessageId`) à la frontière, comme le web. Le web avance le curseur de sa ligne dès que l'accusé est accepté ; iOS ne le fait pas. La ligne garde le curseur d'avant jusqu'à la synchronisation suivante, et l'égalité renverrait un accusé à chaque réouverture. À reprendre si la ligne locale avance un jour son curseur.
