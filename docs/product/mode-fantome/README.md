# Mode fantôme — ne laisser aucune trace tant qu'on n'a pas interagi

> Brouillon de conception, 2026-12-20. Le pilotage vit dans le milestone
> « Le mode fantôme ne laisse aucune trace tant qu'on n'a pas interagi » et ses
> issues : ce document ne porte aucun état de tâche.

## 1. La demande

Directive du porteur, 2026-12-20, citée sans retouche :

> « Mettre dans les privacy les paramètres pour la réception de message (ne plus
> signaler qu'on a reçu le message) et pour les vues dans les stories (afin de
> n'y être plus listé sauf si on y réagit). Une configuration pour ne plus
> afficher qu'on est dans une conversation, ne pas signaler son activité dans la
> conversation, ou ne pas signaler qu'on a lu, vu un média audio vidéo… Chacune
> de ces configurations est réciproque. Ils doivent être regroupés dans un mode
> fantôme afin de ne pas laisser de trace tant qu'on n'a pas réagi ou interagi !
> Si par exemple on like un message alors on marque tous ceux avant comme reçus
> et lus ! Idem si tu likes une vidéo on la marque comme reçue et si elle est lue
> on la marque lue ! Les traces sont préservées sur la machine de l'utilisateur
> afin de pouvoir être transmises à tout moment (notamment pour la lecture, le
> nombre de fois et le pourcentage… pour une vidéo et un audio). Cette prise en
> charge de la vie privée doit être bien faite ! »

Elle tranche aussi #19386 (« les accusés de lecture sont-ils réciproques ? ») :
**oui**, et pour les six réglages.

## 2. Les six traces, mesurées aujourd'hui

Inventaire relevé sur `400904fb3` par commande, pas de mémoire :

```bash
# Les événements socket qui portent une trace
grep -rhoE "[A-Z_]+: '[a-z-]+:[a-z-]+'" packages/shared/types/socketio-events/ \
  | grep -iE "read|deliver|receiv|typing|viewing|attachment-status|consum|story:viewed|pending"
# Les routes REST qui servent ou écrivent une trace
grep -oE '"path": "[^"]*(read|receipt|deliver|receiv|status|views|interactions|consum)[^"]*"' \
  services/gateway/route-manifest.json | sort -u
# Les sites qui lisent une préférence de trace
grep -rn "showReadReceipts\|showTypingIndicator\|showOnlineStatus" services/gateway/src --include=*.ts | grep -v __tests__
```

| # | trace | où elle naît | où elle part | qui la voit | réglage aujourd'hui | réciproque ? |
|---|---|---|---|---|---|---|
| 1 | **remise / réception** | `markMessagesAsReceived` (auto-livraison `autoDeliveryReceipt.ts`, drain de reconnexion `drainDeliveryReceipt.ts`, `POST …/mark-as-received`, `POST …/messages/:id/delivery-receipt`) | `read-status:updated` type `received` ; `deliveredCount` des résumés et des listes ; `GET …/receipts?detail=people` (`deliveredAt`, `receivedAt`) ; `message:pending-delivered` | tous les participants | `showReadReceipts` (le même que la lecture) | non |
| 2 | **lecture** | `POST …/mark-read`, `…/mark-as-read`, accusé exact | `read-status:updated` type `read` ; `readCount`, `readByAllAt` ; `GET …/receipts`, `GET /messages/:id/read-status`, `…/status-details`, `…/read-statuses` | tous les participants | `showReadReceipts` | **non** (#19386) |
| 3 | **vue d'une story** | `POST /social/events` → `PostService.recordView` (`PostView`) | `GET /posts/:id/views`, `GET /posts/:id/interactions` (liste nommée par `namedViewsScope`), `story:viewed` (compteur en direct), `Post.viewCount` / `uniqueViewCount` | l'auteur (et l'admin « comme l'auteur ») | aucun | — |
| 4 | **présence dans la conversation** | `viewing:start` / `viewing:activity` (`ConversationViewingHandler`, #8892) | `viewing:start`, `viewing:stop`, `viewing:snapshot` dans la room de la conversation | les participants | `showOnlineStatus` (« il voit les autres, on ne le voit pas ») | **non** |
| 5 | **activité** (frappe, enregistrement) | `typing:start` / `typing:stop` (`StatusHandler`) | `typing:*` dans la room, sous `dm.typing` (≥ Connaissance) | les participants | `showTypingIndicator` | non |
| 6 | **consommation d'un média** | `PATCH`/`POST /attachments/:id/status`, `messages-writes.ts` | `attachment-status:updated` ; `GET /attachments/:id/status-details` (`listenCount`, `lastPlayPositionMs`, `listenedComplete`, `watchedAt`…) ; `message:consumed` (vue unique) | les participants | `showReadReceipts` (#3907, sujet seul) | non |

Constats qui pèsent sur la conception :

- **Le serveur enregistre toujours, il ne retient que la diffusion.**
  `autoDeliveryReceipt.ts` le dit en toutes lettres : « la préférence décide de
  la DIFFUSION, jamais de l'ENREGISTREMENT ». Le curseur avance pour que les
  pastilles et les appareils de l'utilisateur restent synchrones. Le mode
  fantôme garde cette séparation : il gouverne ce qui est SERVI aux autres.
- **Toutes les portes actuelles sont aveugles au lecteur** (#19385) : elles
  demandent « le sujet partage-t-il ? », jamais « le lecteur partage-t-il ? ».
  C'est ce qu'il faut ajouter pour la réciprocité, porte par porte.
- **« Est dans la conversation » existe** (#8892) et se règle aujourd'hui par
  `showOnlineStatus`, unilatéralement.
- **Un mode fantôme existe déjà, pour la POSITION** : `User.locationGhostAt`
  (#19203), écrit par `services/sharedLocation/locationGhost.ts` seul, servi par
  `PUT /me/location/ghost`, et présenté sur la face Actions du profil iOS
  (#19469, « Mode fantôme — masque ma position pour tous, Sang compris »).
  Ce libellé reste VRAI tant qu'aucun client ne recueille l'accord au palier
  du Sang (#20362) : le serveur n'épargne qu'un Sang qui tient le verrou, et
  personne ne peut encore le tenir (§ 3.3, #25222).

## 3. La loi proposée

Une loi pure dans `packages/shared/utils/trace-visibility.ts`, résolue par la
passerelle, et des gardes qui interdisent qu'un site la réécrive — la forme de
`resolvePresenceVisibility()` et de `resolveForwardSourceVisibility()`.

### 3.1 Les réglages

Ils vivent dans la catégorie `privacy` (« Confidentialité »), comme le demande
la directive.

| trace | clé | défaut | absente, elle vaut |
|---|---|---|---|
| remise | `showDeliveryReceipts` (nouvelle) | partage | la valeur de `showReadReceipts` — c'est ce qui se passe aujourd'hui |
| lecture | `showReadReceipts` (existe) | partage | partage ; **et elle exige la remise** : lire révèle qu'on a reçu |
| vue de story | `showStoryViews` (nouvelle) | partage | partage |
| présence dans la conversation | `showConversationPresence` (nouvelle) | partage | la valeur de `showOnlineStatus` — c'est ce qui se passe aujourd'hui |
| activité | `showTypingIndicator` (existe) | partage | partage |
| consommation d'un média | `showMediaConsumption` (nouvelle) | partage | la lecture effective — c'est ce qui se passe aujourd'hui (#3907) |

Les clés nouvelles sont **facultatives et sans défaut stocké** (comme
`showProfileFigures` et `autoAcquaintance`) : un défaut Zod les écrirait à
`true` à la première écriture de la catégorie, et l'héritage ci-dessus serait
perdu pour qui a coupé ses accusés avant le déploiement. Elles rejoignent
`keptWhenUnnamed` : un client qui ne les connaît pas et remplace le bloc entier
(iOS encode le bloc `privacy` complet) ne rouvre pas ce que la personne a fermé.

### 3.2 La réciprocité

```
visible(trace, sujet, lecteur) ⇔ lecteur = sujet
                              ∨ sang(sujet, lecteur)
                              ∨ ( partage(lecteur, trace) ∧ ( partage(sujet, trace) ∨ divulgué(sujet, trace, objet) ) )
```

- **Le mode fantôme ne s'applique pas au Sang** (directive porteur du
  2026-12-20, #25217) : entre deux personnes du même cercle de Sang, aucune des
  six traces n'est retenue, dans aucun des deux sens. Être Sang, c'est accepter
  le partage le plus profond de ce que l'application sait faire ; qui ne le veut
  pas ne rejoint pas de cercle de Sang. Le lien est celui d'un Sang RÉEL (jamais
  l'accord d'équipe), sans blocage entre les deux, et il vaut pour un mineur
  comme pour un adulte (§ 3.3, #25223) : c'est la passerelle qui le résout, en
  un site (`services/traces/bloodBond.ts`), et les clients montrent ce qu'elle
  sert.

- **Qui se cache ne voit pas** : un lecteur qui a coupé une trace ne reçoit
  celle de personne. C'est le comportement de WhatsApp, demandé par la
  directive.
- **Se cacher n'est pas s'aveugler soi-même** : on relit toujours ses propres
  traces (autres appareils, pastilles).
- **Une interaction divulgue la trace du SUJET, jamais n'ouvre les yeux du
  LECTEUR** : un fantôme qui réagit publie ses lectures jusqu'au message touché,
  il ne voit pas pour autant celles des autres.
- **Un lecteur sans compte** (invité de lien) n'a pas de réglage : il partage,
  par défaut, comme aujourd'hui.
- **La loi RESTREINT, elle n'ouvre rien** : les lois de cercle (#19385,
  `dm.readReceipts` ; `dm.typing` ; `views.identity`) et de blocage restent
  appliquées par-dessus.

### 3.3 Le mode fantôme

**L'interrupteur « Mode fantôme » de l'écran Confidentialité pose les six
traces à « ne pas signaler » ET masque la position.** Chaque réglage reste
ensuite réglable un par un ; l'interrupteur s'affiche allumé quand les sept sont
coupés, éteint quand aucun ne l'est, « Partiel : n sur 7 » sinon. Le serveur n'a
**pas** de champ « fantôme » de plus : son état se lit sur les six clés de
`privacy` et sur `User.locationGhostAt` (#19203).

**Le fantôme avec masquage de position coupe toute émission de position pour
tous, SAUF pour les Sangs** (décision porteur du 2026-12-20, #25213). C'est la
même règle que pour les traces : le mode fantôme ne s'applique pas au Sang
(#25217). Le serveur l'applique à un Sang qui TIENT LE VERROU (accord au pacte
à la version courante, Sang réel, aucun blocage) : la position continue depuis
#20361, et le partage temporaire, « Tu es où ? », la disponibilité aux appels et
la batterie par #25222. Aucun client ne recueille encore l'accord au pacte
(#20362) : tant que le rituel ne le montre pas, la position masquée n'atteint
personne.

**Les textes suivent ce que le serveur FAIT, pas ce que le code autorise**
(audit adversarial de #25222, 2026-12-20). Tant que l'accord n'est recueilli par
aucun client, la rangée « Ma position » dit « Coupée, personne ne la voit,
cercle de Sang compris », et les conditions d'utilisation disent la condition
(« ne continue de la recevoir que si vous avez accepté, pour elle, tout ce que
le Sang ouvre »). Les libellés « sauf mon Sang » des trois clients partent avec
le lot qui recueille l'accord, et une garde de source refuse que l'un arrive
sans l'autre.

**Un mineur du Sang suit les règles du Sang** (décision porteur du 2026-12-20,
#25223). Les six traces l'appliquent dès #25217 : elles ne reposent pas sur un
consentement. Pour la position et le verrou, l'analyse de conformité (jointe à
#25220) demande d'abord une règle d'ENTRÉE en Sang (âge, écart, âge inconnu) :
la protection C7 reste en place tant que #25227 n'est pas tranchée.

**Les CGU disent la règle** (#25220, section « Cercle de Sang ») : entrer dans
un cercle de Sang implique toute ouverture et tout partage avec ses membres ;
chaque partage ajouté au Sang y est nommé avant de s'appliquer ; personne ne
doit y être contraint ; le Sang n'est pas une parenté vérifiée.

**Un groupe fait seulement de Sangs en profite aussi** (décision porteur du
2026-12-20) : la passerelle sert une loi unique « ce groupe n'est fait que de
mon Sang » (#25221 pour la coche, la frappe et la présence ; #25224 pour les
appels, où chaque vignette porte position, distance, batterie et mobilité).

### 3.4 La sortie par interaction

| interaction | ce qu'elle divulgue |
|---|---|
| réagir à un message, y répondre, envoyer un message dans la conversation, voter | **remise et lecture** de tous les messages de la conversation **jusqu'au message touché** (inclus) |
| réagir à une vidéo / un audio | **remise** du média ; **consommation** (lectures, pourcentage maximal, horodatages) s'il a été joué |
| réagir à une story, la commenter, y répondre, répondre à un sticker | **la vue** : le fantôme apparaît parmi les vues de cette story |
| sortir du mode fantôme, ou rallumer une trace | tout ce que cette trace retenait |
| action explicite « transmettre » | ce que l'utilisateur choisit |

Côté serveur, la divulgation d'une conversation est un **filigrane** par
participant (`disclosedThrough`, l'horodatage du message touché) : la trace du
fantôme est servie jusqu'à lui et pas au-delà. La vue d'une story se divulgue
sans stockage neuf : l'interaction est déjà en base (réaction, commentaire,
réponse, réponse de sticker).

### 3.5 Le journal local

Les traces retenues sont journalisées sur l'appareil (iOS d'abord) :

- **contenu** : par message, l'heure réelle de réception et de lecture ; par
  média, le nombre de lectures, le pourcentage maximal atteint, la première et
  la dernière lecture ;
- **borné** (par conversation et en tout, les plus anciennes sortent d'abord) et
  **persistant** (survit au relancement) ;
- **ne quitte jamais l'appareil** sans une sortie du mode fantôme, une
  interaction, ou un geste explicite ;
- **la transmission différée est idempotente** : chaque entrée porte son
  identifiant (message ou média + appareil), et le serveur la fusionne par
  maximum (nombre de lectures, pourcentage) — rejouer n'invente pas de double
  lecture ;
- **l'horodatage transmis est le vrai**, mais le serveur le **borne** : jamais
  avant la création du message (ni avant sa remise pour une lecture), jamais
  dans le futur. Une lecture antérieure à la réception ne se forge pas.

Le curseur de lecture, lui, continue d'avancer côté serveur (pastilles,
synchronisation entre appareils) ; c'est sa **diffusion** que la loi retient.

## 4. Ce qui part À CÔTÉ du champ gardé

La leçon du dépôt : une protection se mesure sur tout ce que la charge
transporte. Chaque porte doit être relue pour ces voisins :

| voisin | ce qu'il révèle | traitement |
|---|---|---|
| `readCount` / `deliveredCount` / `readByAllAt` d'un résumé | dans un tête-à-tête, l'agrégat EST l'accusé nominatif | le sujet fantôme sort du numérateur (déjà fait pour la lecture) ; un lecteur fantôme ne reçoit pas les compteurs des autres (lot 2) |
| `read-status:updated` partagé par toute la room | un seul payload pour tous | un lecteur qui ne partage pas est retiré de l'éventail par sa room personnelle (`.except`) |
| `story:viewed` en direct | « quelqu'un vient de regarder », à la seconde | aucune diffusion pour une vue retenue |
| `Post.viewCount` / `uniqueViewCount` | une story vue par un seul ami : le compteur le nomme | décision ouverte (issue dédiée) |
| ordre d'une liste de vues | la position d'un nom peut dater sa vue | la liste filtrée ne garde que les noms servis, triés après filtre |
| `viewing:snapshot` à l'arrivée | la liste de ceux qui sont là | même loi que `viewing:start` (lot 3) |
| `lastActiveAt` mis à jour par la frappe | l'activité sans l'indicateur | inchangé : la présence a sa propre loi (cercles, `showLastSeen`) |
| `message:consumed` (vue unique) | qu'un média éphémère a été vu | fait de modération du contenu : reste servi à l'auteur (il conditionne la purge) ; à instruire au lot 4 |

## 5. Rétrocompatibilité

- **Défaut = comportement actuel.** Toutes les clés nouvelles absentes
  reproduisent aujourd'hui (héritage du tableau 3.1).
- **Ancien client contre nouveau serveur** : il n'envoie pas les clés nouvelles,
  `keptWhenUnnamed` les protège d'un remplacement ; il reçoit moins d'accusés
  si son utilisateur les a coupés (réciprocité) — c'est la décision.
- **Nouveau client contre ancien serveur** : les clés nouvelles sont ignorées à
  l'écriture (strip Zod) ; le client garde sa valeur locale et la renvoie.
- **Changement visible pour une population existante** : qui a coupé
  `showReadReceipts` avant le déploiement cesse de voir les accusés des autres.
  C'est la réciprocité tranchée par le porteur ; elle s'annonce dans les notes
  de version.
- **Aucune migration de données.**

## 6. E2EE

Rien de ce chantier ne touche au contenu : accusés, vues, présence et
consommation sont des métadonnées que le serveur voit déjà. Dans une
conversation chiffrée, la frappe voyage déjà chiffrée d'appareil à appareil
(#13142) : la loi d'activité s'y applique côté client (lot 3).

## 7. Les miroirs

La loi est en TypeScript partagé ; iOS (`MeeshySDK`) et Android
(`apps/android/core/model`) en portent un miroir pour l'écran et le journal.
Toute évolution touche les trois ; un miroir manquant est une issue.

## 8. Les lots

1. **La loi et les deux premières portes** : la loi pure (réglages, réciprocité,
   divulgation, bornage d'un horodatage différé) ; côté passerelle, accusés de
   remise et de lecture réciproques sur `read-status:updated` et les portes REST
   nominatives, consommation d'un média réciproque sur `status-details`, vues de
   story (liste nommée et `story:viewed`). Gardes de source.
2. **Accusés — complétude** : compteurs agrégés servis à un lecteur fantôme,
   séparation remise / lecture dans les résumés, auto-livraison, drain,
   `attachment-status:updated`, partage de traduction, flamme-œil.
3. **Présence et activité dans la conversation** : `viewing:*` et `typing:*`
   sous la loi réciproque, `showConversationPresence`.
4. **Consommation d'un média** : `attachment-status:updated`, `message:consumed`.
5. **La sortie par interaction côté serveur** : filigrane de divulgation,
   transmission différée idempotente et bornée.
6. **iOS** : le mode fantôme dans l'écran Confidentialité, le journal local, la
   transmission.
7. **Web**, 8. **Android** : les mêmes.
9. **Décision produit** : les posts et réels, et les compteurs de vues.
