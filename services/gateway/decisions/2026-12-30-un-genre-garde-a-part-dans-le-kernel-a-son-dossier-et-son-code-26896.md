# Un genre gardé à part dans le Kernel a son dossier et son code (#26896)

Date : 2026-12-30. Décision du porteur : permettre un code à part pour les messages, les publications et les communautés gardés.

## Contexte

Tous vivent dans le dossier `KEPT`, qui hérite du code du Kernel. La conception de #26055 l'avait voulu : le serveur n'apprend pas ce que l'on garde.

## Décision

- Trois dossiers de plus : `KEPT_MESSAGE`, `KEPT_POST`, `KEPT_COMMUNITY`. Aucun n'existe tant que son propriétaire ne demande pas un code pour ce genre.
- Leur code suit la mécanique des dossiers de médias : même porte OPAQUE, même compteur d'échecs commun, même exigence d'avoir ouvert le dossier pour changer ou retirer son code.
- `POST /me/kernel/items/move` range un élément d'un dossier gardé à un autre. L'appareil réenveloppe la clé de l'élément. Le contenu, le manifeste et l'identifiant ne changent pas. La session doit avoir ouvert les deux dossiers.
- Ces dossiers sortent dans `folders`, jamais dans `categories`, que les clients livrés décodent strictement. À l'ouverture du Kernel, la clé d'un dossier à code propre vaut `null`.
- `KEPT` ne prend pas de code propre.

## Ce que cela coûte

- Le serveur apprend combien de messages, de publications ou de communautés sont gardés, mais seulement pour un genre mis à part.
- Un client qui ne connaît pas ces dossiers ne voit plus les éléments qui y sont rangés, et continue de ranger les siens dans `KEPT`. Un client à jour les range à l'ouverture suivante du dossier.

## Écarté

- Un code sur `KEPT` entier : il ne sépare pas les genres.
- Rechiffrer les éléments déplacés : la clé d'un élément n'est pas liée au nom de son dossier, une réenveloppe suffit.
