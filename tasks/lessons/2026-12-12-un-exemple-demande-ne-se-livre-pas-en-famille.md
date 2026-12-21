## 2026-12-12 — Une correction de CONCEPT ne retire pas le travail livré, et le type technique n'est pas la place dans l'interface (#23432)

Le porteur demandait des Instants vraiment dessinés, et les premiers stickers
live avec l'horloge, « jusqu'à 3 données ». Trois lectures successives :

1. **615550cf3** : douze dessins, « vivant » réduit à un drapeau qui voulait
   dire « horloge », l'heure hors du compte des données, et « 3 » lu comme un
   nombre d'exemples.
2. **Retour porteur** : un sticker vivant est un Instant dont UNE donnée se met
   à jour par événement, on commence par l'horloge, et « 3 » est le plafond de
   tout Instant. J'en ai conclu qu'il fallait RETIRER les onze autres dessins
   (a17453b6b).
3. **Second retour** : c'est un Instant par construction technique, mais une
   FAMILLE à côté des Instants pour l'auteur, et les onze dessins restent
   puisqu'ils respectent les principes (9d653596b).

> **Une correction porte sur ce qu'elle nomme.** « Le but était d'avoir un
> sticker vivant pour voir un exemple » corrigeait le CONCEPT (ce qu'est un
> vivant, ce que vaut « 3 ») ; elle ne demandait pas de supprimer le reste.
> Retirer du travail livré est une décision du porteur : on la propose, on ne
> la prend pas.

> **Le type technique et la place dans l'interface sont deux questions.**
> `kind == .instant` dit comment il est construit ; la puce dit où l'auteur le
> cherche. Les fusionner force à choisir entre un modèle faux et une interface
> fausse. D'où `StickerShelfItem.chip`, distinct de `kind`.

Règles :
- Un nombre adossé à « jusqu'à » est une BORNE : une constante du contrat,
  gardée par un test.
- Après une correction, ne modifier que ce qu'elle vise ; ce qu'elle ne nomme
  pas se garde, ou se pose en question.
