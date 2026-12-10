# « Tu es où ? » — demander sa position à un ami, et garder sa dernière position connue

Issues : #23174 (passerelle), #23175 (iOS), #23176 (web), #23177 (Android), #23178 (confidentialité).
Milestone : « On demande sa position à un ami, et sa dernière position reste sur la carte ».

## La demande du porteur (2026-12-10)

> Développe et intègre dans l'application iOS la possibilité, similaire à la relève de batterie,
> de demander la position à une personne. Quand on demande la position, on émet par la même
> occasion sa position ; ainsi, sur la carte d'ami, relation, on affichera la dernière position
> connue de chacun.

Décisions prises le même jour :

| question | décision |
|---|---|
| qui peut demander | **Ami et au-dessus** |
| que faut-il pour que la position parte | **un « Oui » explicite** de la personne sollicitée ; « Non », fermer ou laisser expirer n'envoient rien |
| précision | **exacte** |
| durée de la dernière position connue | **jusqu'à la prochaine réponse**, sans TTL |

## Ce que ce n'est pas

- Ce n'est pas la demande existante de #19204 (`POST /relations/:userId/location/request`), qui ne
  transporte aucune coordonnée et invite l'autre à DÉMARRER un partage en direct. Celle-ci reste.
- Ce n'est pas un partage en direct : une seule position, figée, datée.

## Le contrat

Modèle : « Tu as la charge ? » (`services/gateway/src/services/battery/batteryAsk.ts`).

### Qui peut demander à qui

La loi unique (`pairAccessAmong`), feature **`location.temporary`** (niveau Ami), consentement
réputé accordé (`consentOf: () => 'granted'`) : la demande n'a pas besoin d'un consentement stocké,
puisque la réponse EST le consentement. C'est exactement la garde de la demande de #19204
(`sharedLocationRequest.ts`), plus les comptes utilisables. Aucune feature de cercle nouvelle,
donc aucun miroir client à changer.

Une personne qui a RETIRÉ sa position au demandeur (`RelationFeatureSetting.locationWithdrawnAt`)
reçoit la demande en silence : le demandeur obtient le même accusé, rien ne part (pas d'oracle sur
un choix privé, comme l'exclusion de la batterie).

Délai : une demande par paire toutes les **30 minutes** (`SHARED_LOCATION_REQUEST_WINDOW_MINUTES`).

### Les événements et les routes

| sens | événement socket | route REST de secours |
|---|---|---|
| demandeur → serveur | `location:ask` `{ userId, own? }` | `POST /relations/:userId/location/ask` `{ own? }` |
| serveur → sollicité | `location:asked` `{ askId, askedAt, asker, askerPosition }` | — |
| sollicité → serveur | `location:ask-answer` `{ askId, answer, position? }` | `POST /relations/location/asks/:askId/answer` `{ answer, position? }` |
| serveur → demandeur | `location:ask-answered` `{ askId, userId, answer, position?, answeredAt }` | — |
| retrait | — | `DELETE /relations/:userId/location/known` (je retire MA dernière position chez lui) |

- `own` et `position` ont la forme de `sharedLocationPositionSchema` (latitude, longitude,
  précision facultative), plus `measuredAt`.
- `answer` vaut `yes` ou `no`. `yes` EXIGE `position` ; `no` n'en porte jamais.
- La demande est scellée 15 min (`location:ask:<askId>`) et consommée une fois (`setnx` sur
  `…:answered`) ; une seconde réponse rend `ASK_GONE`.
- Notification `location_ask` (catégorie iOS `MEESHY_LOCATION_ASK`, Oui / Non) qui nomme le
  demandeur, `collapseId location-ask-<asker>`, expirant avec la demande ; puis
  `location_ask_answered` vers le demandeur. Le texte ne contient JAMAIS de coordonnées.

### La dernière position connue

- **Réciprocité** : si la demande porte `own`, la position du demandeur devient sa dernière
  position connue chez le sollicité, que celui-ci réponde ou non (c'est le demandeur qui l'a
  envoyée).
- **Oui** : la position du sollicité devient sa dernière position connue chez le demandeur.
- Stockage scellé (`sealSecret`, contexte lié à la paire), **sans TTL** :
  `location:known:{<lecteur>}:<émetteur>`, plus l'index `location:known:index:{<lecteur>}`.
  Une nouvelle réponse remplace l'ancienne.
- **Vérifiée à chaque lecture** : n'est servie que si la loi `location.temporary` ouvre encore la
  paire (Ami et au-dessus, pas de blocage), si les deux comptes sont utilisables, si l'émetteur
  n'est pas en fantôme global (`User.locationGhostAt`) et ne l'a pas retirée. Sinon elle n'est pas
  servie ET elle est effacée. Aucun crochet n'est donc nécessaire sur le blocage, la rétrogradation
  ou la suppression de compte : la prochaine lecture nettoie.
- **Retrait** : `DELETE /relations/:userId/location/known` efface ma dernière position chez lui.

### La carte

`GET /relations/locations?include=known` ajoute `known: [{ userId, latitude, longitude, accuracy?,
at }]`. Une personne déjà présente par un partage en direct ou un point de Sang n'y figure pas
(la position la plus vivante gagne). Les clients antérieurs ne demandent pas `known` : rien ne
change pour eux (rétrocompatibilité, #9223).

## iOS (#23175)

- **Demander** : « Tu es où ? » dans le menu de la fiche d'un ami (`FriendPreview`) et dans la
  carte de personne de la carte unifiée (`UnifiedMapScreenActions`), dès Ami. Ma position part avec
  la demande si la localisation est autorisée et que je ne suis pas en fantôme ; sinon la demande
  part sans elle.
- **Être sollicité** : feuille « Mina demande où tu es » avec sa position sur une mini-carte,
  boutons Oui / Non ; la notification porte les mêmes boutons. « Oui » depuis la notification
  ouvre l'app (`.foreground`) pour lire la position au premier plan.
- **La carte** : épingle « dernière position connue » avec son âge (« il y a 3 h »), distincte
  d'un partage en direct ; même chose dans la mini-carte de la fiche d'ami.
  **Une dernière position connue de plus de 12 heures se dessine en semi-transparence**
  (décision porteur du 2026-12-10) : l'épingle et son avatar s'estompent, l'âge reste lisible.
- **Retirer** : « Retirer ma position » sur la fiche de la personne.
- États : refus (« Mina n'a pas partagé sa position »), demande expirée, localisation refusée
  (renvoi vers Réglages), hors ligne (la demande attend le retour du réseau), fantôme.

## Confidentialité (#23178)

Une position exacte gardée sans durée chez une autre personne doit être décrite dans la politique
de confidentialité et l'AIPD : ce qui part, vers qui, combien de temps, comment la retirer.
Analyse `conformite-juridique` avant toute promotion en production.
