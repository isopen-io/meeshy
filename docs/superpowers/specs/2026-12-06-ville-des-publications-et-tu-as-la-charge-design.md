# Ville des publications · « Tu as la charge ? » · glyphes de l'avatar

> Directive porteur du 2026-12-06. Contrats serveur livrés sur la branche
> `claude/publications-position-ville` (passerelle + `@meeshy/shared`). Ce document
> décrit la feature et ce que chaque client (iOS, Android, web) doit en faire.

## 1. La ville d'origine des publications

### Le besoin

Par défaut, une publication (post, réel, story, statut) est accompagnée de la **ville**
d'où elle part. C'est la position **systématique**, jointe sans geste de l'auteur dès que
l'appareil donne accès à sa position, et annoncée par les CGU (§ « Localisation des
publications », version `2026-12-06`).

Elle est **distincte** du **lieu** que l'auteur peut donner à sa publication (adresse,
lieu nommé : `location`, déjà existant, affiché par le badge).

| position | qui la donne | précision | sert à |
|---|---|---|---|
| **ORIGINE** | l'appareil, systématiquement | la ville (grille CITY, environ 10 km) | placer la publication sur la carte quand l'auteur n'a pas donné de lieu |
| **LIEU** | l'auteur, quand il choisit une adresse ou un lieu | exacte (badge) ; carte au quartier par défaut | le badge ; la carte, en priorité sur l'origine |

**La carte des publications utilise les deux** : elle plante le LIEU quand il existe,
sinon la VILLE d'origine. Le serveur le dit par `geoSource` (`PLACE` | `ORIGIN`) : un pin
d'origine se dessine comme une **zone** (cercle diffus, libellé de la ville), jamais comme
une épingle précise.

### Vie privée

- **La position précise ne quitte pas l'appareil** : le client arrondit à 0,1° (grille CITY)
  avant l'envoi ; le serveur ré-arrondit en défense et n'écrit jamais rien de plus fin.
- Réglage **« Joindre ma ville à mes publications »** (`privacy.attachCityToPublications`,
  défaut **activé**) dans les réglages de confidentialité. Coupé, le client n'envoie rien
  et le serveur ignore toute origine reçue. Préférences illisibles côté serveur : rien
  n'est écrit (fail-closed).
- Aucune demande d'autorisation de localisation n'est ajoutée au moment de publier : le
  client n'utilise que l'autorisation **déjà accordée** (iOS « Pendant l'utilisation »,
  Android `ACCESS_COARSE_LOCATION`, web Permissions API `granted`). Sans autorisation,
  la publication part sans ville. L'échec ou la lenteur de la position ne retarde jamais
  la publication (délai court, dernière position connue acceptée).

### Contrat

`POST /api/v1/posts` accepte un champ facultatif, ignoré s'il est invalide (jamais un 400) :

```json
"originPosition": { "latitude": 48.9, "longitude": 2.3, "city": "Courbevoie", "countryCode": "FR" }
```

`city` et `countryCode` viennent du géocodage inverse de l'appareil (iOS `CLGeocoder`,
Android `Geocoder`) ; le web les omet.

Une publication servie porte `geoPoint`, `geoPrecision`, et désormais `geoSource`
(`PLACE` | `ORIGIN` | absent sur les anciennes : absent = `PLACE`), `originCity`,
`originCountryCode`. Retirer le lieu d'une publication la rend à sa ville d'origine
sur la carte.

Sources : `services/gateway/src/services/location/postOriginPosition.ts`,
`createdPostGeo.ts`.

## 2. « Tu as la charge ? »

### Le besoin

Le bouton « Demander un relevé de la batterie » disparaît. Il est remplacé par
**« Tu as la charge ? »** :

1. Le demandeur touche « Tu as la charge ? ». **Son propre niveau de batterie part
   automatiquement avec la demande** (`own`).
2. Le destinataire reçoit une **notification** « X demande si tu as la charge » avec deux
   actions, **Oui** et **Non**. Ouverte dans l'app, une **modale** montre l'avatar de X
   **avec le glyphe batterie de X** (le niveau joint à la demande) et les deux boutons.
3. **Oui ou Non** : le niveau de batterie du destinataire est envoyé **une fois** au
   demandeur (`battery:ask-answered` + une notification « Y a de la charge · Batterie à
   64 % » ou « Y n'a pas de charge · … »).
4. **Fermer la notification ou la modale n'envoie rien.** La demande expire au bout de
   15 minutes.

Même loi et même cadence que l'ancien relevé : entre Sangs (`device.battery.pull`), une
fois toutes les 5 minutes par paire. Un Sang que le destinataire a exclu reçoit le même
accusé qu'un Sang servi, mais rien ne part (pas d'oracle sur le choix du destinataire).

### Contrat

| sens | socket | REST |
|---|---|---|
| demande | `battery:ask` `{ userId, own?: BatteryReport }` → `BatteryAskAck { askId, askedAt }` | `POST /relations/:userId/battery/ask` `{ own? }` |
| reçu par le destinataire | `battery:asked` `{ askId, askedAt, asker: { id, username, displayName, avatar }, askerBattery: { level, charging, measuredAt } \| null }` | notification `device_battery_ask`, catégorie `MEESHY_BATTERY_ASK`, `data`: `askId`, `userId` (demandeur), `askerLevel`, `askerCharging` |
| réponse | `battery:ask-answer` `{ askId, answer: 'yes' \| 'no', report: BatteryReport }` → `BatteryAskAnswerAck` | `POST /relations/battery/asks/:askId/answer` `{ answer, report }` (l'action de notification en arrière-plan passe par ici) |
| reçu par le demandeur | `battery:ask-answered` `{ askId, userId, answer, battery: { level, charging, measuredAt }, answeredAt }` | notification `device_battery` (`batteryKind: 'answer'`) |

Erreurs : `BATTERY_PULL_FORBIDDEN` (403), `BATTERY_PULL_TOO_SOON` (429), `BATTERY_ASK_GONE`
(410 : expirée, déjà répondue, pas la tienne), `BATTERY_INVALID` (400).

Le niveau reçu en réponse reste sur l'avatar du destinataire chez le demandeur jusqu'à ce qu'un
état plus frais de la même personne arrive, ou 30 minutes après sa mesure. Le rattrapage à la
reconnexion ne l'efface pas ; un `battery:cleared` l'efface (la passerelle l'émet aussi quand le
lien ne sert plus cette batterie, sans distinguer les deux). Même règle sur les trois clients.

Toucher la notification ouvre la modale de la demande : depuis la liste des notifications (les
métadonnées portent `askId`, `userId`, `level`, `charging`), depuis le push app fermée (iOS,
Android) ou onglet fermé (web : `/u/<demandeur>?charge=<askId>…`). Une demande disparue répond
« Cette demande n'existe plus ».

Chaînes de notification (8 langues, `notification-string-templates-battery.ts`) :
`battery.askAction`, `battery.askBody`, `battery.answerYesAction`, `battery.answerNoAction`,
`battery.actionYes`, `battery.actionNo`.

L'ancien `battery:pull` reste servi pour les clients antérieurs (rétrocompatibilité) ;
les clients à jour ne l'appellent plus.

Sources : `services/gateway/src/services/battery/batteryAsk.ts`, `batteryAskPush.ts`,
`routes/relations/battery-ask.ts`, `packages/shared/types/battery.ts`.

## 3. Les glyphes posés sur l'avatar

| glyphe | position | règle |
|---|---|---|
| **Batterie** | **en haut à gauche**, posée par-dessus l'avatar | le **chiffre est écrit DANS l'icône**, jamais à côté, **sans « % »** ; en charge : la batterie avec son **éclair** d'abord, le chiffre par-dessus |
| **Niveau de cercle** (Ami, Proche, Sang…) | **en bas à gauche**, par-dessus l'avatar | même pastille qu'aujourd'hui, déplacée |
| présence | inchangée (en bas, côté fin de ligne) | — |

Le glyphe batterie s'applique partout où l'avatar porte la batterie, et dans la modale
« Tu as la charge ? » pour le niveau du demandeur. Sous la taille minimale où le chiffre
ne se lit plus, l'icône garde son remplissage sans chiffre (le libellé accessible dit
toujours le niveau). Le chiffre garde un contraste lisible sur le remplissage (encre
claire sur teinte foncée, ou contour), et se dessine en RTL sans miroir.

## 4. Critères de fin, par plateforme

- [ ] publier envoie `originPosition` arrondie quand l'autorisation existe et que le réglage est activé ;
- [ ] réglage « Joindre ma ville à mes publications » dans la confidentialité (7 langues) ;
- [ ] carte : pin `ORIGIN` = zone + nom de la ville, pin `PLACE` = épingle ;
- [ ] « Tu as la charge ? » remplace « Demander un relevé » partout où il existait ; le niveau du demandeur part avec ;
- [ ] notification à actions Oui / Non (iOS catégorie `MEESHY_BATTERY_ASK`, Android actions, web bannière) ; fermer n'envoie rien ;
- [ ] modale du destinataire : avatar du demandeur + son glyphe batterie + Oui / Non ;
- [ ] réception de la réponse : le niveau s'affiche sur l'avatar du destinataire chez le demandeur ;
- [ ] glyphe batterie en haut à gauche, chiffre dans l'icône, sans « % », éclair en charge ;
- [ ] niveau de cercle en bas à gauche.
