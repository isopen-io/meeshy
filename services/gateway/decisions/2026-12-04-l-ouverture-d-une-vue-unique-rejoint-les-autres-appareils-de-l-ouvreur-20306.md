## L'ouverture d'une vue unique rejoint les AUTRES appareils de l'ouvreur

**Date** : 2026-12-04 · **Issue** : #20306 (famille de #16688 et #7578) · **Milestone** : « La file de rejeu hors ligne ne remet que ce qui est encore VIVANT, et à qui elle doit »

### Contexte

Alice a un téléphone et une tablette ; la socket de la tablette est fermée.
Elle ouvre une photo à vue unique depuis son téléphone. À la reconnexion, la
tablette n'apprend rien : la bulle y annonce encore « non ouverte » jusqu'à une
relecture complète de `GET …/messages`.

La cause est structurelle. `enqueueForOfflineParticipants` décide de la
joignabilité **par COMPTE** — `queueKey = p.userId ?? p.id`, puis
`connectedUsers.has(queueKey)` — et **l'appareil qui vient d'ouvrir fournit
cette connexion**. Le prédicat répondait donc toujours « joignable » pour
l'ouvreur : il mesurait la présence de l'ÉMETTEUR, jamais celle du
destinataire, qui est un AUTRE appareil du même compte.

C'est mot pour mot le défaut que le préambule d'`enqueuePersonalMessageMark.ts`
DÉCRIT depuis #16688, et la porte inconditionnelle qu'il ouvre existe pour
cette audience exacte. Elle nommait TROIS familles — `starred`,
`hidden-for-me`, `restored-for-me` — et **la seconde affirmation de cette
énumération n'avait pas été vérifiée** (leçon 261 : « ces familles appliquent
la règle » est vérifiable, « ce sont LES familles où elle s'applique » presque
jamais). `message:consumed` la satisfait exactement, et le cycle 213 de la
routine temps réel l'a mesurée dehors.

### Décision

**`enqueueViewOnceOpenedMark` est la quatrième porte de la même unité**, et
elle enfile le fait NOMINATIF sous la clé de l'ouvreur, inconditionnellement.

**Elle a de plus que les trois autres une SECONDE audience**, et c'est ce qui
décide de tout le reste du lot :

| audience | porte | charge | comment l'audience est décidée |
|---|---|---|---|
| les PARTICIPANTS absents | `enqueueOfflineMessageMutation` | anonymisée (le compteur, sans personne) | `connectedUsers.has(queueKey)` |
| les autres APPAREILS de l'ouvreur | `enqueueViewOnceOpenedMark` | nominative | inconditionnel |

L'anonymisation de la première reste entière (#18556) : une ouverture
nominative est un accusé de lecture, et elle partirait sans la garde
`showReadReceipts` ni l'exclusion des comptes bloqués. Rien n'est relâché — le
nom de l'ouvreur n'est écrit que dans SA file, drainée par ses seules sockets,
et un compte ne lit pas la file d'un autre.

### `ACTOR_ADDRESSED_EVENT_TYPES`, strictement plus large que `PERSONAL_MARK_EVENT_TYPES`

Fondre les deux ensembles était la forme naturelle, et elle est refusée. Le
doc-comment de `PERSONAL_MARK_EVENT_TYPES` affirme « jamais par
`enqueueForOfflineParticipants` » : **vrai des trois, faux de `consumed`**, qui
en a besoin pour servir le compteur anonymisé aux absents.

Et le témoin qui garde cette phrase aurait passé **pour la mauvaise raison** :
il cherche le littéral `enqueueForOfflineParticipants` dans les fichiers
producteurs, et `broadcastViewOnceFact` n'y arrive pas par ce nom — il y arrive
par le manager. Élargir son itération aurait rendu vert un témoin dont le SENS
devenait faux.

Le discriminant des deux ensembles est donc le nombre d'AUDIENCES, pas la
nature de la marque. Le balayage « toute famille adressée à l'acteur a un
producteur » itère l'ensemble LARGE ; celui qui interdit l'éventail de
conversation garde l'ensemble ÉTROIT, avec sa raison écrite sur place.

### La clé de dédup est PRÉFIXÉE, et sa raison a été corrigée dans le lot

`consumed-by-reader:<messageId>`. La file de l'ouvreur reçoit AUSSI les entrées
anonymisées de ce même message — les ouvertures des AUTRES participants — sous
`consumed:<messageId>:<compteur>`. Perdre la nominative au profit d'une
anonymisée coûterait à l'appareil absent **la seule chose qui scelle sa
rangée** : `payload.userId`, le champ sur lequel le puits web sort.

**La première rédaction de cette section affirmait que la clé par défaut
ENTRERAIT en collision avec ces entrées. C'est faux, et c'est mesuré** :
l'identité de dédup est `(dedupKey ?? messageId, eventType)`
(`deliveryQueueOrdering.dedupIdentity`), donc `<messageId>` et
`consumed:<messageId>:<compteur>` sont déjà disjointes. Le lot s'était écrit un
mécanisme qu'il n'avait pas vérifié — exactement ce que le dépôt reproche à un
doc-comment qui ÉNONCE une contrainte sans la confronter à son producteur.

Ce que le préfixe achète, et qui le justifie quand même : **la disjonction
devient une propriété de CE producteur**, au lieu de dépendre de la forme de
clé de l'AUTRE. Elle tient aujourd'hui par le compteur que `queuedFact`
appose — rien ne l'y oblige. Le jour où quelqu'un simplifie cette clé, ou la
retire pour revenir au défaut, les deux producteurs écrivent la même identité
et la supplantation est **silencieuse** : aucun témoin ne la voit, et le
symptôme est une rangée qui reste « non ouverte » sur un appareil. Un piège
armé, désarmé pour le prix d'un préfixe — pas une collision réparée.

Elle est STABLE en `messageId` : l'ouverture est un fait par
(lecteur, message), posé une seule fois (`firstConsumption` garde l'unique
appelant), et le dernier état est le seul vrai.

### La question ouverte de l'issue, tranchée

#20306 laissait au lot le soin de décider : « le web lit-il le compteur global,
ou cesse-t-on d'enfiler pour lui ? » Les deux branches sont REFUSÉES.

- **Le web ne lit pas le compteur global, par DÉCISION #7578** : la vue unique
  se consomme PAR PERSONNE, et lire le compteur GLOBAL comme « ouvert par moi »
  est exactement le défaut que #7578 a retiré. `applyMessageConsumed` sort sur
  `data.userId !== viewerId`, et c'est juste.
- **On ne peut pas cesser d'enfiler « pour le web »** : la file est par COMPTE
  et ne sait pas quel client la drainera — un compte a un onglet web ET une app
  iOS. La condition n'est pas exprimable.

L'entrée anonymisée reste donc, et elle est utile : iOS
(`ConversationSyncEngine+Ecritures`) et Android (`EphemeralApplier`) y lisent
`viewOnceCount`. Son inertie côté web est une **conséquence de #7578, pas un
oubli** — et c'est le fait nominatif, et lui seul, qui rend le drain du web
utile là où il importe : `sealViewOnceIn` sur MA rangée.

### Ce que l'appareil absent GARDE, et qui n'est pas un badge périmé

#20306 décrit le symptôme comme une bulle qui « annonce encore *non ouverte* ».
C'est vrai et c'est le moins grave. Le puits web du fait nominatif est
`sealViewOnceIn` → `sealViewOnce`, qui ne pose pas seulement `consumedByMe` :
il **vide `content`, `translations` et `attachments`**. Et le cache de fil est
PERSISTÉ sur disque (`persisted-shapes`, forme
`conversations/:id/messages` ; « le cache du lecteur survit aux versions de
l'application, seul `CACHE_SCHEMA` le purge », #18923).

L'appareil qui n'apprend pas l'ouverture **garde donc sur son disque le texte,
les traductions et les URL de pièces jointes** d'une vue unique que son
propriétaire a déjà consommée — jusqu'à ce qu'il rouvre cette conversation et
que la revalidation de fond lui rende cette page, où `sealedIfOpened` purge
enfin (le serveur servant `consumedByMe: true`). La fenêtre est donc BORNÉE,
pas infinie ; elle dure aussi longtemps que l'appareil n'ouvre pas ce fil.

C'est ce qui distingue cette famille de sa quasi-jumelle
`message:countdown-started`, dont le relais a DÉCIDÉ de s'en remettre au pull,
avec sa raison écrite (« les autres appareils l'apprendront à leur prochain
`GET …/messages`, qui sert `expiresAt` par lecteur — l'échéance est durable,
l'annonce ne l'est pas »). Cette décision est juste pour elle et ne se transpose
pas : **là-bas le pull corrige une DATE, ici le pull est ce qui ÉVINCE un
contenu.** Ne pas « réparer » le décompte par rote au motif que celle-ci l'a
été.

### L'enfilage passe AVANT le refus sur `manager`

`broadcastViewOnceFact` refuse tôt sur un `manager` absent — rien à émettre, et
la porte de CONVERSATION passe par ce manager. La porte des marques
personnelles, elle, résout sa file par le REGISTRE : elle n'a aucun besoin du
transport vivant.

Posée après ce refus (sa place au premier jet), elle aurait fait dépendre le
seul recours **DURABLE** de la disponibilité de l'**ANNONCE** : un manager
absent — démarrage, arrêt, Socket.IO non monté — privait l'appareil éteint de
l'entrée qui existe précisément pour lui, et pour une raison sans rapport avec
lui. C'est l'inverse de l'arbitrage que ce chemin tient partout ailleurs, et
que le relais du décompte éphémère écrit en une phrase : « l'échéance est
durable, l'annonce ne l'est pas ».

### Le lecteur SANS COMPTE est enfilé lui aussi

Pour un invité de lien, `authContext.userId` porte un `Participant.id`, qui est
bien sa clé de file. Il n'a qu'une session, donc l'entrée lui revient le plus
souvent en ÉCHO — inoffensif, la charge portant un état ABSOLU. Conditionner
l'enfilage à « a-t-il un compte ? » remettrait un prédicat là où ce module vient
d'en disqualifier un : on ne sait pas quel APPAREIL a agi, et c'est toute la
raison de cette porte.

### Conséquences

- La porte des marques personnelles compte quatre familles, et son préambule
  dit désormais pourquoi son énumération en portait trois.
- `ACTOR_ADDRESSED_EVENT_TYPES` est l'ensemble que la règle gouverne ; une
  cinquième famille adressée à l'acteur doit y entrer, sans quoi le balayage
  des producteurs ne la cherche pas.
- `enqueueViewOnceOpenedMark` est inscrit à `ENQUEUE_CALLS`
  (`live-emission-before-enqueue-sweep`) : sa limite n°2 dit qu'un nom inconnu
  ÉCHAPPE, et un producteur neuf ne s'y inscrit pas tout seul.
- La purge (`view-once-purged`) n'est PAS concernée : elle ne nomme personne et
  n'a pas d'acteur dont le compte soit l'audience.
