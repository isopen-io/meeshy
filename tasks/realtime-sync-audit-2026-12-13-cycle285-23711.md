# Cycle 285 — l'arrêt d'un partage de position atteint le nœud qui l'héberge (#23711)

## D'où vient ce lot

Du suivi que le cycle 284 a NOMMÉ en fermant #23600, et qui disait déjà
l'essentiel : « **un lot qui PARTAGE une lecture partage aussi les conséquences
de toute écriture restée locale.** La question à poser en fin de lot n'est pas
seulement “qu'ai-je corrigé ?” mais “ce que je viens de rendre visible partout,
qui le met à jour, et depuis où ?” ».

Le suivi était juste, et **il décrivait le moins grave des trois défauts de sa
famille.** Voir § 1.

## Le défaut, et le fait que son énoncé le sous-estimait

`LocationHandler.sessions` est une `Map` d'instance. #23600 l'a miroitée en
LECTURE ; l'ÉCRITURE restait par nœud. #23711 nomme un écrivain —
`handleLiveLocationStop` reçu depuis un second appareil du même compte — et
range les quatre autres dans un paragraphe « non mesurés ici ».

Mesurés, deux d'entre eux coûtent **strictement plus** :

| écrivain | le nœud émetteur diffuse | ce qui survit |
|---|---|---|
| `handleLiveLocationStop` | la rétractation, à la room (l'adaptateur la fait traverser) | l'entrée résiduelle. Les clients ont retiré l'épingle ; **le rattrapage la rallume** chez chaque arrivant |
| `endSessionsForClosedConversation` | **rien** (sa boucle ne voit rien localement) | l'entrée **ET l'épingle**, sur une position réelle, jusqu'à 8 h, dans un fil que les clients ont retiré de leur cache |
| `endSessionsForDepartedMember` | **rien** | idem, dans un groupe qui vient de l'exclure ; et son appareil garde le GPS allumé |

Autrement dit : **à deux nœuds, les quatrième et cinquième fins de vie de ce
handler redeviennent inopérantes** — celles que son en-tête a écrites, avec leur
coût chiffré, deux cycles plus tôt.

## Ce que le lot fait

Un canal `serverSideEmit` (`socketio/liveLocationStopRelay.ts`, sur le patron de
`TALKIE_JOIN_RELAY`) portant un ordre en TROIS formes : `stopped` ferme EN
SILENCE, `expire-member` et `expire-conversation` DIFFUSENT. Les cinq écrivains
sont statués un par un dans l'en-tête du module.

Détail, formes rejetées (la clé partagée du talkie, l'adressage par identité de
#16800, le booléen « déjà annoncé ? ») :
`services/gateway/decisions/2026-12-13-l-arret-d-un-partage-de-position-atteint-le-noeud-qui-l-heberge-23711.md`.

## Les cinq choses que ce lot a apprises

### 1. Un suivi nomme le défaut qu'on a VU, et le classement « non mesuré » protège les autres

#23711 est né d'une observation faite en livrant #23600, donc sur le chemin que
ce lot-là touchait : l'arrêt explicite. Les deux fins de vie du CONTENEUR et de
l'APPARTENANCE ne passent par aucun verbe de socket — elles arrivent par une
route — donc elles n'étaient pas sous les yeux, et elles ont hérité d'une phrase
de politesse : « n'ont pas été mesurés ici ».

Cette phrase est honnête et **elle a la forme d'une autorisation**. Un lot qui
l'aurait suivie à la lettre aurait livré le canal pour le défaut le MOINS cher de
sa famille, en laissant les deux autres derrière un paragraphe qui dit qu'on y
reviendra.

> **Un relevé de suivi hiérarchise par ce qu'il a VU, jamais par ce que ça
> coûte**, et les deux ordres n'ont aucune raison de coïncider — le site le plus
> visible est celui qu'on vient de toucher, pas le plus exposé. C'est la leçon
> « une garde qui protège la population la plus NOMBREUSE peut manquer la plus
> EXPOSÉE » portée du code au PILOTAGE : avant d'ouvrir le lot d'un suivi,
> mesurer les voisins que le suivi a rangés dans son dernier paragraphe.

### 2. Une boucle de relais ne rougit pas : elle PEND

La propriété « un ordre n'engendre pas un ordre » paraissait une discipline de
site d'appel : le relais est au-DESSUS de l'effet, l'écoute ne reçoit que les
effets locaux, et un reviewer voit la ligne fautive dans un diff.

**Mutation faite, mesure prise** : placer le relais DANS l'effet fait se renvoyer
la balle aux deux nœuds sans borne, la suite n'échoue jamais, et jest ne peut pas
l'interrompre parce que la boucle est SYNCHRONE. La commande a été tuée par son
délai de 120 s, et le symptôme qu'un CI aurait rendu est « le job a expiré ».

Et le non-écho de `serverSideEmit` — mesuré, `if (request.uid === this.uid)
return` — **ne protège pas** : il empêche un nœud de se servir lui-même, pas deux
nœuds de s'alimenter l'un l'autre. C'est la garde qu'on croit avoir et qui garde
autre chose.

> **Un défaut dont le symptôme est un PEND échappe à la mesure qui attrape les
> autres** : une suite ne rend pas un verdict, donc il n'y a rien à lire. Les
> deux remèdes sont nécessaires et aucun ne subsume l'autre — un VERROU dans la
> production (la boucle devient impossible, pas interdite) et une BORNE dans le
> harnais, qui NOMME ce qu'elle voit pour qu'un pend ne se lise pas comme une
> panne d'infrastructure.

Le verrou a une précondition, et elle est écrite sur place : les trois effets
sont synchrones. Le jour où l'un devient asynchrone, il cesse de couvrir sa queue
**et** supprime en silence un relais légitime parti pendant ce temps.

Conséquence de méthode, mesurée dans la même passe : **le verrou rend
INOFFENSIVE la mutation la plus probable** (brancher l'écoute sur la méthode
publique, qui relaie) — donc indétectable, 42 témoins verts. C'est la bonne issue
et il faut le dire, sans quoi le prochain lot lira ce vert comme une absence de
garde.

### 3. Une détection de capacité par la SURFACE est un diagnostic faux à chaque appel

Le précédent du dépôt (`TalkieHandler.interServerOf`) décide qu'un `io` est un
canal inter-nœuds s'il porte `serverSideEmit` et `on`. **Un vrai `Server` les
porte toujours**, adaptateur de grappe ou non : `InMemoryAdapter.serverSideEmit`
se contente d'un `console.warn('this adapter does not support the
serverSideEmit() functionality')` — mesuré sur `socket.io-adapter@2.5.9`, et il
ne JETTE pas, donc un `try/catch` ne le voit pas non plus.

Reprendre la forme du précédent aurait fait écrire cette ligne **à chaque arrêt
de partage sur le déploiement d'aujourd'hui**, qui est mono-nœud : un
avertissement qui nomme une fonctionnalité absente, sur un chemin où tout va
bien. Le dépôt paie ailleurs, et chiffre, ce que coûte un diagnostic qui accuse
l'arbre au lieu du lot.

> **« Cette surface existe-t-elle ? » et « cette capacité existe-t-elle ? » sont
> deux questions, et la seconde ne se lit sur aucun objet** quand l'absence de
> capacité est implémentée par une dégradation silencieuse. Elle se demande au
> site qui la POSE — ici `attachSocketIORedisAdapter`, qui la déclare dans un
> `WeakSet` (et non un drapeau de processus : deux serveurs coexistent dès qu'un
> témoin monte deux nœuds).

Portée non traitée, et écrite dans la décision : `TalkieHandler` porte encore la
détection par surface.

### 4. Un renommage reclasse l'inventaire d'un cliquet, il ne l'étend pas

Le budget de taille a exigé une extraction avant l'ajout (règle 3 de #4426). Le
composeur d'exclusion de blocage est sorti du handler vers
`liveLocationAudience.ts`, sans qu'une seule ligne d'émission change.

**Le cliquet de #16745 est devenu rouge sur les DEUX annonces** : il reconnaît le
composeur à son ORTHOGRAPHE (`EXCLUSION_COMPOSER = '_fromSocketExcept'`), comme
la loi de participation vivante. C'est son comportement JUSTE — une chaîne qu'il
ne reconnaît plus est à instruire, jamais à supposer conforme — et c'est la même
propriété que le dépôt écrit déjà d'`audience-law-scope` : « un lot qui touche le
discriminant reclasse l'inventaire entier ».

> Ce qui mérite d'être retenu est le SENS du rouge : il n'accusait pas le
> renommage, il demandait la relecture que tout renommage de ce genre doit
> provoquer. Un cliquet qui serait resté vert sous cette extraction aurait été le
> défaut.

### 5. Une référence croisée vers une issue est une affirmation sur son CONTENU — et ce lot l'a recommise en la corrigeant

Le critère 2 de #23711 demandait de corriger un pointeur PÉRIMÉ :
`liveLocationCut.ts` envoyait, depuis #16794, chercher « le canal partagé, suivi
par #16800 ». #16800 est fermée et a tranché **l'autre** forme (l'exclusion par
identité, « la seule réellement sans état ») : un lecteur envoyé là n'y trouve
pas son sujet. Corrigé, avec le patron RÉEL (`talkieCut.ts`) et la nouvelle issue
(#23722).

**Et le lot a écrit, dans l'en-tête de son propre module, « suivi (#23720) »
avant que l'issue existe. Elle a reçu le numéro 23721.** Un pointeur faux de la
même famille, dans le commit qui corrigeait le premier, posé par la même main et
pour la même raison : un numéro paraît assez stable pour être anticipé.

> **Un numéro d'issue ne s'écrit qu'APRÈS que l'issue existe.** La règle est
> idiote, et c'est précisément ce qui la rend nécessaire : rien dans un `#23720`
> ne signale qu'il a été deviné, et le dépôt a déjà payé un pointeur qui a
> survécu à son sujet. Ouvrir l'issue, lire le numéro rendu, puis l'écrire.

## Gates

- `npx tsc --noEmit` : 0.
- Famille de la position + adaptateur Redis + talkie + les cliquets d'hygiène
  touchés : **114 suites / 1 345 témoins** verts.
- **42 témoins neufs** : 11 inter-nœuds sur le handler (deux nœuds, sockets
  distantes sérialisées), 26 sur le canal, 5 sur **deux vraies instances
  Socket.IO et un `redis-server` RÉEL**.
- **ROUGE PROUVÉ, sept mutations, et chacune rend un ensemble DIFFÉRENT** :
  l'arrêt ne relaie plus ⇒ 3 ; l'hôte rediffuse un arrêt explicite ⇒ 1 ; une
  sortie se ferme en silence ⇒ 1 ; le verrou de ré-entrance retiré ⇒ 1, et
  retiré AVEC le relais mal placé ⇒ 2, dont le harnais qui NOMME la boucle (sans
  la borne du harnais : un PEND) ; le schéma resserré sur l'ObjectId ⇒ **9** ;
  `dispose` qui ne retire plus son écoute ⇒ 1 ; la détection par la surface ⇒ 1.
- Une huitième mutation est VERTE **par construction** : brancher l'écoute sur la
  méthode publique (qui relaie) est absorbé par le verrou. Écrit plutôt que
  découvert — § 2.
- `LocationHandler.ts` : **999 lignes contre 996 avant le lot**, par deux
  extractions préalables (les deux lectures de blocage rejoignent
  `LiveLocationBlockCut`, qui tenait déjà leurs mémoires ; le composeur
  d'exclusion devient son module).

## Ce qui reste, nommé

- **#23721 — la PRÉEMPTION d'un démarrage reste par nœud.** « Un compte ne
  partage qu'une position par conversation » est tenu par NŒUD : deux appareils
  qui démarrent sur deux nœuds laissent deux entrées, le rattrapage en rejoue
  deux pour le même `userId`, et c'est l'ordre de `fetchSockets()` qui décide
  laquelle gagne — y compris la périmée. L'entrée orpheline diffuse en prime, à
  son terme, un `stopped` qui retire l'épingle du partage encore vivant. Le canal
  de ce lot est ce qu'un démarrage doit emprunter.
- **#23722 — la coupure par BLOCAGE reste par nœud**, et c'est une propriété de
  CONFIDENTIALITÉ : jusqu'à 120 positions GPS successives servies à un compte qui
  vient de bloquer le partageur (`BLOCK_SET_REFRESH_MS` chiffre la minute en
  points). Statuée hors de ce lot avec sa raison : ce qu'elle écrit est un FILTRE
  et non une fin de vie, et le filtre ne voyage pas par décision de #23600 — un
  ordre de coupure est une QUATRIÈME forme, qui nomme une paire de comptes.
- **#23692** reste ouverte par décision mesurée (l'énumération des conversations
  candidates à l'instantané de reconnexion).
