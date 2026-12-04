# Cycle 229 — l'ouverture d'une vue unique rejoint les autres appareils de l'ouvreur (#20306)

**Date** : 2026-12-04 · **Issue** : #20306 · **Milestone** : « La file de rejeu
hors ligne ne remet que ce qui est encore VIVANT, et à qui elle doit » (#242)
· **PR** : #21463

## Comment ce lot a été trouvé

Pas par un balayage neuf. Le cycle 228 avait laissé #20415 et #20410 ouvertes,
dont les suites exigent un train de release iOS — hors de portée d'un conteneur
sans Xcode. La relecture du module que le cycle 228 touchait
(`enqueuePersonalMessageMark`) a rendu la question utile, et c'est le module
lui-même qui la pose dans son préambule :

> **Un test de joignabilité posé sur le COMPTE ne dit rien d'un événement dont
> l'ACTEUR est ce compte.**

Le préambule nomme TROIS familles qui souffrent de ce défaut. La **seconde
affirmation** de cette énumération — « ce sont LES familles où la règle
s'applique » (leçon 261) — n'avait pas été vérifiée. `message:consumed` la
satisfait exactement, et le cycle 213 l'avait déjà mesurée dehors sans que le
lot soit pris.

> Devant une énumération dans un préambule qui DÉCRIT un défaut, la question
> n'est pas « ces familles sont-elles servies ? » mais **« quel autre
> événement a le compte ACTEUR dans son audience ? »**.

## Le défaut

`enqueueForOfflineParticipants` décide de la joignabilité par COMPTE
(`queueKey = p.userId ?? p.id`, puis `connectedUsers.has(queueKey)`), et
l'appareil qui vient d'ouvrir fournit cette connexion. Le prédicat répondait
donc toujours « joignable » pour l'ouvreur — il mesurait la présence de
l'ÉMETTEUR.

Alice ouvre une vue unique sur son téléphone, tablette déconnectée. À la
reconnexion, la tablette n'apprend rien : la bulle y annonce encore « non
ouverte » jusqu'à une relecture complète de `GET …/messages`.

## Le correctif

`enqueueViewOnceOpenedMark`, quatrième porte de la même unité. Détail,
alternatives et arbitrages :
`services/gateway/decisions/2026-12-04-l-ouverture-d-une-vue-unique-rejoint-les-autres-appareils-de-l-ouvreur-20306.md`.

Ce que ce lot ajoute à la doctrine du dépôt :

- **`consumed` est la première famille DOUBLE-AUDIENCE** de cette file : les
  participants absents reçoivent le compteur anonymisé par l'éventail de
  conversation, l'ouvreur reçoit le fait nominatif par la porte
  inconditionnelle. D'où `ACTOR_ADDRESSED_EVENT_TYPES`, strictement plus large
  que `PERSONAL_MARK_EVENT_TYPES`.
- **Fondre les deux ensembles aurait rendu un témoin VERT pour la mauvaise
  raison.** Celui qui garde « aucune ne passe par l'éventail de CONVERSATION »
  cherche le littéral `enqueueForOfflineParticipants` dans les fichiers
  producteurs ; `broadcastViewOnceFact` n'y arrive pas par ce nom — il y arrive
  par le manager. Élargir son itération l'aurait laissé passer en rendant son
  SENS faux. Deux ensembles, deux itérations, la raison écrite sur place.

## La question ouverte de #20306, tranchée dans les DEUX sens

L'issue laissait au lot : « le web lit-il le compteur global, ou cesse-t-on
d'enfiler pour lui ? » Les deux branches sont refusées.

- Le web **ne lit pas** le compteur global, **par décision #7578** : la vue
  unique se consomme PAR PERSONNE, et lire le compteur GLOBAL comme « ouvert
  par moi » est le défaut que #7578 a retiré. L'inertie du drain anonymisé côté
  web est une CONSÉQUENCE de cette décision, pas un oubli.
- « Cesser d'enfiler pour le web » **n'est pas exprimable** : la file est par
  COMPTE et ne sait pas quel client la drainera — un compte a un onglet web ET
  une app iOS.

> Une question ouverte peut avoir ses DEUX branches fausses, et la bonne réponse
> être ailleurs. Ici elle était : rendre le drain du web utile **là où il
> importe** (ma propre ouverture), pas rendre lisible ce que #7578 a
> délibérément fermé.

## Le symptôme est plus grave que #20306 ne le disait

L'issue décrit une bulle qui « annonce encore *non ouverte* » — un badge
périmé. Mesuré en livrant : le puits web du fait nominatif est `sealViewOnce`,
qui **vide `content`, `translations` et `attachments`**, et le cache de fil est
PERSISTÉ sur disque (`persisted-shapes`, forme `conversations/:id/messages`,
#18923 — « le cache du lecteur survit aux versions de l'application »).

L'appareil qui n'apprend pas l'ouverture garde donc **le texte, les traductions
et les URL de pièces jointes** d'une vue unique déjà consommée, jusqu'à ce
qu'il rouvre ce fil et que la revalidation lui rende cette page (où
`sealedIfOpened` purge, le serveur servant `consumedByMe: true`). Fenêtre
BORNÉE, pas infinie — et dimension 1 (sécurité), pas seulement 13.

> **Un défaut de convergence se qualifie sur ce que l'appareil absent GARDE,
> pas sur ce qu'il AFFICHE de faux.** La première question rend un badge, la
> seconde rend un contenu sur un disque.

### La quasi-jumelle, et pourquoi elle ne se répare PAS par rote

`message:countdown-started` a le même profil — per-(lecteur, message),
self-acted, deux rooms personnelles, aucune entrée de file — et son relais a
DÉCIDÉ de s'en remettre au pull, avec sa raison écrite sur place : « l'échéance
est durable, l'annonce ne l'est pas ». Cette décision est juste pour elle.

Le discriminant : **là-bas le pull corrige une DATE, ici le pull est ce qui
ÉVINCE un contenu.** Un cycle futur qui transposerait ce lot au décompte
dépenserait un créneau de file pour corriger un affichage.

Et l'enumération des autres `broadcastToUser` self-acted a été faite et rend
un **négatif conclusif** : `profile:updated`, `profile:decor-updated`,
`sticker:library-updated`, `user-preferences:updated` et
`pack:installation-updated` portent tous un état d'un COLLECTIF de compte
qu'un écran refetche, et aucun n'est une entrée de file (qui est clé par
`messageId` + `conversationId`). Ne pas refaire ce relevé.

## Ce que ce cycle a appris sur LUI-MÊME

**Le lot s'est écrit un mécanisme qu'il n'avait pas vérifié, et l'a corrigé
avant la fusion.** Le doc-comment et la décision affirmaient qu'une clé de
dédup par défaut entrerait en COLLISION avec les entrées anonymisées. Mesuré
faux : l'identité de dédup est `(dedupKey ?? messageId, eventType)`
(`deliveryQueueOrdering.dedupIdentity`), donc `<messageId>` et
`consumed:<messageId>:<compteur>` sont déjà disjointes.

C'est exactement ce que le dépôt reproche à un doc-comment qui ÉNONCE une
contrainte sans la confronter à son producteur — commis par le lot qui cite
cette règle, et pour la seconde fois dans l'histoire de ce fichier (§ du
cycle 202 : « écrire une règle ne l'applique pas au lot qui l'écrit »).

Le préfixe reste, avec sa vraie raison : la disjonction devient une propriété
de CE producteur au lieu de dépendre de la forme de clé de l'AUTRE. Un piège
armé désarmé, pas une collision réparée — et la différence entre ces deux
phrases est tout ce qui sépare une décision instruite d'une superstition.

> **La relecture d'un lot contre son propre diff n'est pas une formalité de fin
> de cycle : c'est l'étape où l'on confronte ses affirmations à leur
> producteur.** Celle-ci a tenu dix minutes et a changé une décision.

## Un second défaut du lot, trouvé en relisant son propre diff

L'enfilage avait été posé APRÈS le `if (!manager) return` de
`broadcastViewOnceFact`. La porte des marques personnelles résout sa file par le
REGISTRE et n'a aucun besoin du transport : placée là, elle faisait dépendre le
seul recours **DURABLE** de la disponibilité de l'**ANNONCE**. Un manager
absent — démarrage, arrêt, Socket.IO non monté — privait l'appareil éteint de
l'entrée qui existe précisément pour lui.

> **Quand on ajoute un chemin DURABLE à une unité qui en a un VIVANT, relire
> les refus précoces de l'unité** : ils ont été écrits pour le chemin vivant, et
> ils gouvernent désormais les deux.

## Preuve

| gate | verdict |
|---|---|
| `personal-message-mark-offline-queue.test.ts` | 24/24 |
| `broadcastViewOnceFact.test.ts` | 15/15 |
| ROUGE prouvé avant correctif | 8 rouges / 38, les 30 préexistants verts |
| `tsc --noEmit` (gateway) | 0 erreur |
| `src/socketio` + `src/__tests__/unit/socketio` + `src/services/messaging/__tests__` | 404 suites, 5 269 témoins |
| `src/routes/conversations` + `/me` + `/sync` | 12 suites, 112 témoins |
| cliquets `delivery-queue-door-sweep`, `live-emission-before-enqueue-sweep`, `detached-promise-catch-sweep`, `preference-writer-sweep` | verts, inventaires VIDES |
| `journal-one-file-per-entry-guard`, `claude-md-paths-exist-guard` | 29/29 |

## La CI de ce lot : quatre rouges, ZÉRO dans le diff — et ce que ça a appris

Le lot est resté NON FUSIONNÉ à la fin du cycle, et pas pour un défaut de code.
Le détail vaut d'être consigné, parce que trois des quatre pièges rencontrés se
rejoueront.

### 1. Un run ANNULÉ laisse un `Verdict CI` ROUGE qui ressemble à un défaut

Erreur de manœuvre, la mienne : j'ai relancé `workflow_dispatch` à chaque
commit. Le groupe de concurrence annule le run précédent, et son job
d'agrégation — qui refuse de passer sur des dépendances annulées — rend
`failure`. Une session suivante lisant « Verdict CI: failure » sur cette PR
aurait cherché un bug là où il n'y en avait pas.

> **Grouper ses commits AVANT de dispatcher.** Un run annulé n'est pas neutre :
> il publie un rouge qui a l'air d'un verdict.

### 2. Les deux morts de la tranche 2/3 sont des ARRÊTS DE RUNNER, mesurés

Les deux tentatives finissent sur `The runner has received a shutdown signal` /
`terminated by signal SIGTERM`, **avec 1 007 suites toutes PASS dans le
journal**. Et la durée nomme la cause : la tranche 2/3 a mis **9 min 8 s sur
`dev`** et **35 min chez moi avant d'être tuée**, pendant que les tranches 1/3
et 3/3 gardaient leurs 8 à 10 minutes.

**Rejouée LOCALEMENT sur la même tête : 4 min 49 s, 1 091/1 095 suites,
16 208/16 214 témoins.** Les quatre suites rouges locales sont celles que le
`CLAUDE.md` documente (binaires média absents) plus le cliquet `tsc`, aucune
dans le périmètre du lot. **Facteur sept entre l'hôte de CI et celui-ci.**

> **Une durée est une MESURE, et c'est elle qui sépare « mon code pend » de
> « l'hôte rame ».** La question n'est pas « le job est-il rouge ? » mais
> **« combien de temps a-t-il mis, et combien en met la base ? »** — deux
> timestamps dans l'API, et l'hypothèse « j'ai introduit un blocage » tombe en
> une commande.

### 3. `Tests · web` : 200 rouges, dont UN seul est réel

Déterministe (mêmes 200 aux deux tentatives, ensembles identiques), et le diff
ne touche **aucun** fichier sous `apps/` ni `packages/`. Mesuré localement sur
la MÊME tête : **37 355 verts / 1 rouge** sur la suite complète.

Le mécanisme est documenté par le dépôt lui-même
(`apps/web/src/test-support/act-leak-guard.test.ts`, « la cascade du
2026-10-06 », #9481) : **un témoin qui dépasse son délai DANS un `act()` fait
tomber les fichiers SUIVANTS.** Le déclencheur est
`top-band-hold.test.tsx`, qui sonde une bannière **500 × 20 ms = 10 s** :
1 234 ms ici, 10 257 puis 11 097 ms en CI. Un budget d'horloge calibré trop
juste, sur un hôte sept fois plus lent.

**Et l'unique rouge local EST le témoin de la garde anti-cascade** — sur un
fichier que ce lot ne touche pas. La garde censée borner l'amplification ne
tient pas, et il faut la suite COMPLÈTE pour le voir : en isolation, les trois
suites incriminées passent. Issue ouverte : **#21472**.

> **Un rouge DÉTERMINISTE n'est pas forcément un rouge de code.** Celui-ci se
> reproduit parce que l'hôte est reproductiblement lent, pas parce que le
> dépôt est faux — et la seule façon de le savoir est de rejouer la suite
> ENTIÈRE localement, parce que l'amplification n'existe qu'à cette échelle.

### Ce que j'ai refusé de faire

Fusionner. J'avais écrit sur la PR « si `Tests · web` reste rouge au rejeu, je
ne fusionne pas » ; il est resté rouge. Les preuves locales sont fortes et les
rouges sont tous expliqués hors du diff — mais la consigne du porteur est
« CI verte, puis fusion », et la relire comme « CI verte ou bien expliquée »
serait se donner raison après coup. La PR reste OUVERTE avec ses bloqueurs
écrits, ce que la routine prescrit explicitement pour ce cas.

## Ce que ce cycle laisse ouvert

- **#20415** (oracle `count` > `userIds.length`, exclusion pilotée par un
  tiers) — le constat 2 (éviction au lieu de vidage) est DÉJÀ soldé dans le
  dépôt (`evictForInsert`) ; les constats 1 et 3 attendent #20410.
- **#20410 étapes 2 et 3** — train de release iOS puis mesure d'usage avant de
  couper `userIds` de la charge. Hors de portée d'un conteneur sans Xcode.
- **Aucune dette client ouverte par ce lot** : les trois puits de
  `message:consumed` existent déjà et l'entrée leur arrive.
- **#21472** (ouverte par ce cycle) : un témoin web au budget d'horloge trop
  juste rend la suite ENTIÈRE rouge par cascade, et la garde anti-cascade est
  rouge sur `dev`. Bloque la fusion de #21463.
- **#21463 elle-même** : prête, prouvée localement, à fusionner dès que la CI
  peut rendre un verdict. Mon unique rejeu est consommé.
- **#20971, groundwork fait pour le prochain cycle** : trois de ses quatre
  populations sont DÉJÀ fermées (`PARTICIPATION_VIVANTE` par #20969,
  `withoutDeadShareLinks`, plancher d'historique). **Il reste la demande de
  message en attente** — `GET /mentions/me` ne consulte jamais
  `messageRequestAt`, que l'éventail push exclut. Remesurer avant d'écrire une
  ligne : l'issue décrit un état de 2026-11-29.
