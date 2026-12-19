## L'arrêt d'un partage de position atteint le nœud qui l'héberge, par un canal `serverSideEmit` (#23711)

**Date** : 2026-12-13 · **Statut** : en vigueur · **Famille** : #21081 (constat C8), #16745, #16794, #16800, #23598, #23599, #23600

### Le défaut

`LocationHandler.sessions` est une `Map` d'INSTANCE. #23600 l'a MIROITÉE sur la
grappe en **lecture** (le sac de la socket qui héberge le partage, lu par
`fetchSockets`) ; l'**écriture** restait par nœud. Les fins de vie qui n'arrivent
pas par la socket du partageur ne touchaient donc que la carte du nœud qui reçoit
le verbe.

Trois écrivains, **deux coûts distincts** — et c'est cette distinction qui décide
de la forme du correctif :

| écrivain | ce que le nœud émetteur diffuse | ce qui survit chez l'hôte |
|---|---|---|
| `handleLiveLocationStop` d'un SECOND appareil | `location:live-stopped` à la room, que l'adaptateur fait traverser | l'entrée RÉSIDUELLE et sa minuterie. Les clients ont retiré l'épingle ; le rattrapage la **rallume** chez chaque arrivant, et depuis #23600 chez ceux de TOUS les nœuds |
| `endSessionsForClosedConversation` | **rien** : sa boucle ne voit aucune session locale | l'entrée **et** l'épingle, sur une position réelle, jusqu'au terme — dans un fil que les clients ont retiré de leur cache sur `conversation:closed`, donc sans recours |
| `endSessionsForDepartedMember` | **rien**, pour la même raison | idem, dans un groupe qui vient d'exclure le partageur |

Le premier est l'OMISSION dont #23600 a élargi le rayon, et c'est le seul que le
titre de #23711 nomme. **Les deux autres sont pires, et ils n'étaient pas
mesurés** : à deux nœuds, les quatrième et cinquième fins de vie de ce handler
redeviennent inopérantes — exactement le coût que son en-tête chiffre pour la
mort du socket, « jusqu'à 8 heures ».

Latent : N = 1 en production (`container_name` fixe, aucun `replicas` — le compte
de #21946).

### La décision

Un **canal entre instances** — `serverSideEmit`, l'adaptateur Redis — portant un
ordre en **trois formes**, une par producteur :

| forme | l'hôte |
|---|---|
| `stopped` | ferme l'entrée **EN SILENCE** : la rétractation est déjà sur le fil, et la rediffuser annoncerait deux fois la même fin |
| `expire-member` | avance le terme **et** diffuse |
| `expire-conversation` | idem, sur chaque entrée du fil |

Site unique : `services/gateway/src/socketio/liveLocationStopRelay.ts`. Les
méthodes publiques du handler font l'effet local **puis** relaient ; une écoute
ne reçoit que les trois **effets locaux** (`_stopTarget`).

### Les formes rejetées

#### Une clé partagée, sur le patron de `talkie:cut:<de>:<vers>`

C'est le seul exemplaire RÉEL du dépôt (`services/talkie/talkieCut.ts`), et c'est
celui que le doc-comment de `liveLocationCut.ts` promettait. **Rejeté pour la
raison que #23600 a déjà instruite sur le registre lui-même** : une clé qui
survit au processus qui l'a écrite rejoue, à chaque arrivant, la fin de vie que
la feature existe pour couvrir. Le talkie peut se le permettre — une prise de
parole vit deux minutes, et son `cut` ne fait que TAIRE. Un ordre d'arrêt de
position devrait vivre huit heures pour couvrir le pire cas, et un ordre périmé
relu par un nœud qui vient de redémarrer **tuerait un partage légitimement en
cours** (« une session INCONNUE n'est jamais une session TERMINÉE »).

#### L'adressage par IDENTITÉ, comme #16800

#16800 a tranché qu'une room par compte battait un canal, « la seule qui soit
réellement sans état ». **La question n'est pas la même** : là-bas elle était
« qui ne doit RIEN recevoir ? », et une room nomme un destinataire sans que
personne tienne de carte. Ici elle est « quel nœud héberge cette session, et
comment lui dire de la fermer ? » — la chose à atteindre n'est pas un
destinataire mais un REGISTRE.

#### Un booléen « déjà annoncé ? » au lieu de trois formes

Il demanderait à l'hôte de redériver ce que l'émetteur sait. Trois formes, trois
producteurs, trois effets : la différence entre `stopped` et `expire-member` est
gardée par deux témoins qui tombent chacun sous l'échange de l'autre.

### Ce que le canal ne garantit pas, écrit plutôt que supposé

`serverSideEmit` est un `publish` Redis : il ne persiste rien, il n'attend
personne, un nœud injoignable à cet instant ne rattrapera pas l'ordre.
**Le recours est le TERME** — la même borne que #16800 et que l'omission de
#23600. La dégradation est donc **MONOTONE** : un canal muet (nœud unique,
adaptateur en mémoire, panne Redis) rend exactement ce que le dépôt faisait
avant ce lot, et deux témoins le figent (`channel: 'aucun'`).

### Trois propriétés mesurées dans l'adaptateur, pas supposées

`@socket.io/redis-adapter@8.3.0`, `dist/index.js` :

1. l'ordre atteint les autres nœuds (`pubClient.publish(requestChannel, …)`) ;
2. **il n'écho pas à l'émetteur** : `if (request.uid === this.uid) return` — ce
   sur quoi repose le fait que l'effet local ne soit pas refait, et que
   `expire-member` ne rediffuse pas ;
3. la charge traverse `JSON.stringify` — d'où un ordre **plat, de chaînes**, la
   leçon des épochs de #23600 appliquée au second transport.

Les trois sont prouvées sur **deux vraies instances et un `redis-server` réel**
(`live-location-stop-cross-instance-23711.test.ts`), parce qu'aucun double ne
peut rendre ce verdict.

### Le canal se décide par le FAIT, pas par la surface

Un vrai `Server` porte **toujours** `serverSideEmit`. Sans adaptateur de grappe,
`InMemoryAdapter` s'y contente d'un `console.warn('this adapter does not support
the serverSideEmit() functionality')` (mesuré sur `socket.io-adapter@2.5.9` — il
ne JETTE pas). Une détection par la surface ferait donc écrire cette ligne à
**chaque arrêt de partage sur le déploiement d'aujourd'hui**, qui est mono-nœud :
un avertissement qui nomme une fonctionnalité absente, sur un chemin où tout va
bien.

Le discriminant est donc le fait, déclaré par le seul site qui le connaisse —
`hasSocketIOClusterAdapter` (`socketio/redis-adapter.ts`), un `WeakSet` et non un
drapeau de processus : deux serveurs coexistent dans un même processus dès qu'un
témoin monte deux nœuds. Il se retire à la fermeture de l'adaptateur.

**Conséquence de portée, non traitée ici** : `TalkieHandler` détecte son propre
canal par la surface (`interServerOf`), donc il émet un `serverSideEmit` sur un
adaptateur en mémoire à chaque `talkie:join` inconnu localement. Antérieur à ce
lot, sans effet fonctionnel, et à reprendre avec lui.

### Un ordre n'engendre pas un ordre — un VERROU, pas une discipline

Un relais placé par erreur dans un **effet** au lieu d'au-**dessus** fait se
renvoyer la balle à deux nœuds **sans borne**. Le non-écho ci-dessus ne protège
pas de cela : il empêche un nœud de se servir lui-même, pas deux nœuds de
s'alimenter l'un l'autre.

Mesuré en mutant ce lot, en DEUX temps, et le second corrige le premier :

- sans borne de harnais, la suite inter-nœuds **ne rougit pas, elle PEND** — la
  boucle est synchrone, jest ne peut pas l'interrompre, et un CI rend « le job a
  expiré » ;
- **avec la borne, elle ne rougissait toujours pas pour deux des trois formes**
  (mesuré par l'audit adversarial : un relais posé dans `expireMember` mettait
  170 ordres sur le canal avec 11 témoins VERTS). La borne du harnais s'exprime
  par un `throw`, qui remonte dans `serverSideEmit`, donc dans le `try/catch` de
  `relayLiveLocationStop`, dont le `onError` de production est un
  `logger.debug` : **le harnais nommait la boucle à un journal, jamais à jest.**

  > Une garde de harnais qui s'exprime par un `throw` ne vaut que si personne
  > entre elle et le témoin ne l'attrape — et le code de production qu'on
  > éprouve est, par construction, entre les deux.

  Le harnais RELÈVE donc ses boucles (`interServerLoopsSeen`), et le témoin lit
  deux choses dont aucune ne subsume l'autre : le NOMBRE d'ordres sur le fil et
  les boucles vues. Les trois formes sont couvertes, et les trois mutations sont
  prouvées rouges.

D'où un verrou de ré-entrance dans le module (`applyingOrder`), **en SAVE/RESTORE
et non en remise à `false`** — sous imbrication, un `finally` interne libérerait
le verrou pendant que l'application externe court encore, et le candidat qui
l'atteindra est nommé par cette décision même (#23722, dont l'ordre de coupure
« dont chaque nœud dérive l'effet » est précisément un effet qui voudra
relayer). Sa **précondition est écrite** :
les trois effets sont SYNCHRONES (retrait d'une entrée, avance du terme,
diffusion — aucun `await`). Le jour où l'un devient asynchrone, le verrou
cesserait de couvrir sa queue d'exécution **et** supprimerait en silence un
relais légitime parti pendant ce temps. C'est la seule façon dont cette garde
peut nuire.

Le harnais de grappe borne par ailleurs la profondeur du canal (8) et **nomme**
la boucle, pour qu'un harnais qui pend ne se lise pas comme une panne
d'infrastructure.

### Les identifiants sont OPAQUES, jamais des ObjectId

Son précédent du talkie borne son `userId` par `^[0-9a-fA-F]{24}$`. Ici ce serait
FAUX, et en silence :

- `normalizeConversationId` rend l'identifiant **tel quel** quand la résolution
  ne trouve rien ou qu'elle jette — le salon global s'appelle `meeshy` ;
- `userId` est `SocketUser.id` : un `User.id`, ou le `Participant.id` d'un invité
  de lien.

`sessionKey` les traite déjà comme opaques (il PRÉFIXE par la longueur).

**La première de ces deux raisons est INATTEIGNABLE, et l'audit adversarial l'a
mesurée** : le salon global EXISTE en base avec `identifier: 'meeshy'`, donc
`normalizeConversationId` le RÉSOUT en ObjectId ; la chaîne brute ne survit qu'à
une résolution vide ou jetée, et dans ces deux cas `_resolveParticipantId`
interroge `Participant.conversationId`, colonne `@db.ObjectId`, ce qui fait jeter
Prisma — le `catch` du verbe rend la main sans relayer. **Aucune entrée du
registre ne peut être clavetée par un `conversationId` non-ObjectId.** Le choix
reste le bon par prudence, et sa raison est le `userId` — et lui seul.

> **Une raison INATTEIGNABLE coûte comme une raison FAUSSE** : elle envoie le
> prochain lecteur protéger un cas qui n'existe pas, et elle masque celle qui
> porte vraiment la décision.

**Et la borne est 255, alignée sur le VERBE qui alimente le canal**
(`SocketLocationLiveStopSchema.conversationId` est `.max(255)`) — le premier jet
posait 128, c'est-à-dire une borne plus étroite en aval, qui aurait fait jeter en
silence chez le récepteur un ordre que l'émetteur avait accepté.

Deux témoins figent l'opacité, et la mutation inverse rend **treize** rouges sur
les trois suites du lot (44 témoins). Le premier jet annonçait neuf, mesurés sur
DEUX suites pendant que le reste du document en citait quarante-deux : un compte
est une affirmation, et sa PORTÉE en est une aussi.

### Ce que ce lot NE fait pas, et que son premier jet s'attribuait

**Il ne coupe pas le GPS du partageur.** La décision écrivait, pour la sortie
d'un membre, « son appareil garde le GPS allumé pour un partage que le serveur a
jeté » — vrai du défaut, et présenté comme un coût que ce lot retire. **Mesuré
sur les deux clients (#23727), aucun n'arrête son partage sur
`location:live-stopped`** : Android n'en alimente que sa carte d'épingles, iOS
que sa liste. La rétractation retire l'épingle CHEZ LES PAIRS, et c'est tout ce
qu'elle a jamais fait.

La phrase venait du doc-comment de `endSessionsForDepartedMember` (« le seul
point d'accroche par lequel son propre appareil apprend qu'il doit couper le
GPS »), que ce lot a REPRISE et amplifiée au lieu de la confronter. Les trois
sites sont corrigés ; l'effet reste à livrer, et c'est #23727.

> Une note qui attribue à un mécanisme un effet qu'il n'a pas se PROPAGE, et son
> coût n'est pas la phrase : c'est le lot suivant qui croira la dimension produit
> livrée.

### Ce qui reste par nœud, nommé

- **#23721** — la PRÉEMPTION d'un démarrage. L'invariant « un compte ne partage
  qu'une position par conversation » est tenu par NŒUD : deux appareils qui
  démarrent sur deux nœuds laissent deux entrées, le rattrapage en rejoue deux
  pour le même `userId`, et c'est `fetchSockets()` qui décide laquelle gagne. Le
  canal de ce lot est ce qu'un démarrage doit emprunter.
- **#23727** — la rétractation ne coupe AUCUN GPS, sur aucun client.
- **#23722** — la coupure par BLOCAGE. Ce que `cutPair` écrit est un FILTRE
  (`blockRelated`), pas une fin de vie, et ce filtre **ne voyage pas** par
  décision de #23600. Un ordre de coupure est une quatrième forme, qui nomme une
  paire de comptes et dont chaque nœud dérive l'effet. À instruire avec le canal
  en main, pas dans le lot qui le pose.
