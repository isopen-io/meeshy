## 2026-12-29 : Une publication posée sur une scène ne voyage que par son adresse, et sa carte compte une impression (#26804, #26805, #26806)

**Statut** : Accepté. Lois et vecteurs dans `packages/shared`, rejoués par iOS, Android et le web.

### Contexte

Demande du porteur du 2026-12-29 : un lien posé a plusieurs formes, que le double toucher fait défiler ; un texte tapé qui est une adresse devient un lien ; la mention a ses variantes ; un post, un réel ou une story posé dans une autre scène y montre sa carte (description, vues, j'aime, commentaires), sans autre geste que l'ouvrir, et cet affichage compte une impression, jamais une vue.

### Décision

1. **Changer de forme, c'est changer de gabarit ou d'apparence, rien d'autre.** Un lien passe d'un `link.*` à l'autre (`SCENE_LINK_STYLES`), une mention d'une apparence de texte à l'autre (`SCENE_MENTION_VARIANTS`). L'adresse, la personne, la place et l'échelle ne bougent pas. Aucun kind ni champ nouveau : un ancien client montre un sticker qu'il connaît, ou son emoji de repli.
2. **Un texte devient un lien seulement s'il est ENTIÈREMENT une adresse**, et seulement si la saisie l'a changé (`sceneLinkFromText`). Une phrase qui contient une adresse reste une phrase, et annuler rend son texte à l'auteur.
3. **La carte d'une publication est un lien `link.card` marqué `linkContent`.** Auteur, description, couverture et compteurs ne s'écrivent jamais dans la scène : chaque lecteur lit la publication avec ses droits. Refusée ou éteinte, la carte le dit et n'ouvre rien.
4. **Sa taille est fixe** (`SCENE_CONTENT_CARD`) : elle ne saute pas quand la publication arrive.
5. **Montrée dans une scène lue, elle compte une impression** (surface `citation`) de la publication montrée, même dans une vignette du fil où elle n'ouvre rien. Le composeur, un aperçu, une page montée d'avance, une carte en chargement ou indisponible n'en comptent aucune.
6. **Une image qui part reste neutre.** Une couverture, une miniature ou une vidéo exportée atteint des lecteurs dont on ne connaît pas les droits : seule une publication publique y montre son contenu.
7. **Un lien se pose à une taille qui tient dans la scène** (`sceneLinkPosedScale`), estimée sur la longueur de son titre et de son hôte. Le titre voyage entier, le dessin en montre 28 signes. L'échelle est écrite dans le sticker : tous les lecteurs montrent la même taille, et quand un titre arrive après la pose, elle suit la nouvelle largeur en gardant le grossissement de l'auteur.

### Alternatives écartées

- **Écrire l'auteur et la description dans la scène** : une publication réservée aux amis serait lisible par tous ceux qui voient la scène, et resterait lisible après sa suppression.
- **Un kind `publication`** : l'ancien contrat refuserait la scène entière.
- **Convertir une adresse au milieu d'une phrase** : l'auteur perdrait son texte sans l'avoir demandé.
