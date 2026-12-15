## 2026-12-15 : la carte trouve les publications, STATUS compris, et une personne n'y sort qu'une fois (#24047)

### Contexte

Demande du porteur : « dans la carte il faut avoir une possibilité de trouver les
posts aussi » ; « le post, réel ou status doit apparaître sur les cartes en
évitant de doublonner ».

État mesuré avant le lot. `GET /social/posts?scope=nearby` et son alias
`GET /posts/nearby` partagent `chargerPostsProches` et servent les quatre types,
sans recherche. `GET /posts/nearby/density` rendait `byType{POST,REEL,STORY}` :
un STATUS comptait dans `count`, jamais dans `byType`. `GET /relations/locations`
pouvait servir la même personne deux fois, dans `items` (partage en direct) et
dans `blood` (dernier point Sang).

### Décision

Tout est ADDITIF (#9223) : aucun champ retiré ni renommé, aucun paramètre requis.

| ce qui change | avant | après |
|---|---|---|
| `byType` d'une cellule de densité | `{ POST, REEL, STORY }` | `{ POST, REEL, STORY, STATUS }` |
| `GET /posts/nearby`, `GET /social/posts?scope=nearby` | `lat, lng, radiusKm, cursor, limit` | les mêmes, plus `q` facultatif (1 à 80 caractères) |
| `blood` de `GET /relations/locations?include=blood` | tous les points Sang | moins les `userId` déjà dans `items` À LA PRÉCISION EXACTE |
| `@meeshy/shared/types/map-publication` | absent | `MapPublicationMarker`, `dedupeMapPublications` |

**`byType.STATUS` ne déplace pas le seuil.** Il se juge toujours sur POST + REEL +
STORY, et une cellule de STATUS seuls reste une présence (`count` masqué, pas de
`byType`). Les trois clients livrés ne lisent que POST, REEL et STORY : une
cellule de STATUS seuls servie avec un `byType` leur arriverait tout à zéro, donc
cesserait de se peindre. La clé de plus, elle, est tolérée par les trois
décodeurs (web : lecture par clé nommée ; iOS : `CodingKeys` ; Android :
`ignoreUnknownKeys = true`). Le type partagé garde `NEARBY_DENSITY_TYPES` à trois
entrées (les puces de filtre du web en dérivent) et déclare
`NEARBY_DENSITY_COUNTED_TYPES` à quatre ; `NearbyDensityByType.STATUS` est
facultatif, parce qu'une passerelle antérieure ne le sert pas.

**`q` restreint, il n'élargit jamais.** La clause se pose sous `$and` dans
`$geoNear.query`, À CÔTÉ des gardes (PUBLIC, non supprimé, non expiré) ; les
publications posées du lecteur, lues hors de `$geoNear`, sont filtrées par la
même règle en mémoire. Elle apparie `content`, `metadata.location.name`,
`originCity` et l'auteur. Site unique : `services/location/nearbyPublicationSearch.ts`.

- L'entrée n'atteint `$regex` qu'échappée : un littéral, insensible à la casse.
- Un `q` vide ou blanc vaut « pas de recherche » ; plus de 80 caractères ou un
  `q` répété rendent `400`, avant toute lecture.
- **Sous une recherche, les auteurs séparés du lecteur sont écartés DANS
  `$geoNear`.** Sans `q`, la liste les filtre à la relecture seulement (témoin
  `test_nearby_listGeoNearQuery_isUntouchedByTheDensityBlockFilter`, inchangé) ;
  avec `q`, ce filtrage tardif laisserait `hasMore` dire qu'un auteur bloqué a
  publié le texte cherché.
- **La branche auteur passe par la loi de découvrabilité** (#8104) : chercher un
  nom est une résolution nom → compte. Les comptes dont le pseudo ou le nom
  affiché contient `q` sont lus (200 au plus), `undiscoverableAmong` retire ceux
  que le lecteur n'a pas le droit de trouver, et le reste part en
  `authorId: { $in }`. Une lecture de préférences qui échoue écarte tout le monde
  (repli restrictif de la loi).
- Une `Post` n'a pas de protection de contenu au sens d'un message (ni vue
  unique, ni flou, ni chiffrement au niveau de la ligne) : tout ce que `q`
  apparie est un champ que la liste sert déjà en entier à ce lecteur. C'est la
  loi de `globalPostSearch`, qui apparie `content` sous l'audience du fil.

**Une personne = un repère.** `composeRelativesMap` retire de `blood` les
`userId` présents dans `items` : le partage en direct l'emporte. Relevé des
lecteurs avant de retirer : aucun client du dépôt ne demande `include=blood`
(web : `include=ended` ; iOS : `include=known` ; Android : aucun `include`), donc
personne ne s'appuie sur la présence simultanée. L'historique et la distance d'un
Sang vivent sur leurs propres routes, que ce lot ne touche pas.

### Alternatives rejetées

- **Ajouter STATUS à `NEARBY_DENSITY_TYPES`.** Le web en dérive ses puces de
  filtre et son type `Record<…>` : la constante changerait une interface et
  casserait la compilation d'un client qui construit `{ POST, REEL, STORY }`.
- **Servir un `byType` aux cellules de STATUS seuls.** Fait disparaître la
  cellule chez les clients livrés (voir ci-dessus).
- **`$lookup` de l'auteur après `$geoNear`.** Une jointure par publication du
  rayon, et la loi de découvrabilité à réécrire en agrégation.
- **Filtrer la recherche après la relecture Prisma.** La pagination par décalage
  compterait des publications non servies, et `hasMore` deviendrait un oracle.

### Conséquences

- La recherche est un balayage : une expression non ancrée ne s'appuie sur aucun
  index au-delà de l'index géographique. Elle est bornée par le rayon, par la
  page et par les plafonds de débit existants (30/min par adresse).
- La branche auteur s'arrête à 200 comptes : au-delà, un nom très répandu ne
  retrouve pas toutes les publications par leur auteur.
- Les traductions (`Post.translations`) ne sont pas appariées, contrairement à
  `globalPostSearch`.
- Un client neuf ne lit pas le nombre de STATUS d'une cellule de STATUS seuls :
  elle reste une présence, et la liste de la zone les sert.
- Le manifeste des routes et les catalogues ne bougent pas : aucune adresse n'est
  ajoutée, et ils ne portent pas les paramètres de requête.

**Correction après l'audit adversarial (même jour).** Le premier jet retirait
le point Sang dès qu'un partage en direct existait, quelle que soit sa
précision. Or le défaut d'un partage est `city` : un Sang recevait alors une
maille de 12 km à la place du point exact que le pacte lui doit, et un partage
flouté renouvelé masquait le point indéfiniment sans « descendre » (#20359).
Le point Sang ne cède donc qu'à un partage EXACT. Un partage flouté et un point
Sang sortent tous deux ; le client les réduit à un repère en gardant le plus
fin. `q` s'additionne aux gardes existantes, il n'en remplace aucune ; la borne
de temps de la recherche, l'écho « recherche appliquée » et le refus des
caractères de contrôle sont des suivis ouverts en issues.

