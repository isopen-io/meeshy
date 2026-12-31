## Un genre gardé à part dans le Kernel a son dossier et son code (#26896)

Date : 2026-12-30. Décision du porteur : permettre un code à part pour les messages, les publications et les communautés gardés.

### Contexte

Tous vivent dans le dossier `KEPT`, qui hérite du code du Kernel. La conception de #26055 l'avait voulu : le serveur n'apprend pas ce que l'on garde.

### Décision

- Trois dossiers de plus : `KEPT_MESSAGE`, `KEPT_POST`, `KEPT_COMMUNITY`. Aucun n'existe tant que son propriétaire ne demande pas un code pour ce genre.
- Leur code suit la mécanique des dossiers de médias : même porte OPAQUE, même compteur d'échecs commun (sa limite est dite plus bas), même exigence d'avoir ouvert le dossier pour changer ou retirer son code.
- `POST /me/kernel/items/move` range un élément d'un dossier gardé à un autre. L'appareil réenveloppe la clé de l'élément. Le contenu, le manifeste et l'identifiant ne changent pas. La session doit avoir ouvert les deux dossiers. La réponse nomme ce qui a bougé (`moved`) et ce qui y était déjà (`already`) : une demande dont la réponse s'est perdue se rejoue.
- L'appareil garde la donnée associée d'origine : `dek:<clientItemId>:v1` pour un ajout avec code, `dek-deposited:<clientItemId>:v1` pour un dépôt converti (`origin: 'deposit'`). Il rouvre sa nouvelle enveloppe avant de l'envoyer : l'ancienne ne revient pas.
- Il emploie la clé que `POST /me/kernel/folders` rend, pas celle qu'il a proposée, et solde ses retraits dus avant de ranger.
- Un code ne se prépare que pour un dossier qui existe.
- Ces dossiers sortent dans `folders`, jamais dans `categories`, que les clients livrés décodent strictement. À l'ouverture du Kernel, la clé d'un dossier à code propre vaut `null`.
- `KEPT` ne prend pas de code propre.

### Ce que cela coûte

- Le serveur apprend combien de messages, de publications ou de communautés sont gardés, mais seulement pour un genre mis à part.
- Un client qui ne connaît pas ces dossiers ne voit plus les éléments qui y sont rangés, et continue de ranger les siens dans `KEPT`. Un client à jour les range à l'ouverture suivante du dossier.

### Limite connue

**Soldée par #26902** : le code d'un dossier ne se compte plus (`2026-12-31-seul-le-code-du-kernel-se-compte-et-il-remplace-celui-d-un-dossier-26902.md`). Ce qui suit décrit l'état d'avant.

Une ouverture réussie, celle du Kernel comprise, remet le compteur d'échecs à zéro. Qui connaît le code du Kernel peut donc essayer deux codes d'un dossier, rouvrir le Kernel, et recommencer sans pause. Cela vaut déjà pour Images, Vidéos, Documents et Audio. Compter à part les échecs d'un dossier rapproche un propriétaire distrait de l'effacement total : c'est un arbitrage du porteur, tranché dans une issue à part.

### Écarté

- Un code sur `KEPT` entier : il ne sépare pas les genres.
- Rechiffrer les éléments déplacés : la clé d'un élément n'est pas liée au nom de son dossier, une réenveloppe suffit.

**Limite connue, côté apps.** La recherche d'un doublon ne regarde que `KEPT`. Garder de nouveau un message déjà rangé à part en fait une seconde copie, qui rejoint son dossier à la prochaine ouverture. Rien ne se perd ; la copie de trop s'enlève à la main.
