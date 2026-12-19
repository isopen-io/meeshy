## Le registre des regards vit dans `socket.data`, et l'innommable y est ABSENT (2026-12-13, #23599)

### Contexte

`ConversationViewingHandler.bySocket` / `byConversation` sont des `Map`
d'INSTANCE. Les deux questions du handler y étaient posées, donc à un seul
nœud :

- `viewersOf(c)` — QUI regarde. Elle alimente `viewing:snapshot`
  (`alreadyHere`), la seule chose qui apprend à un pair qui ouvre son écran que
  quelqu'un est déjà là.
- `isHere(u, c)` — ce compte regarde-t-il encore, depuis un de ses appareils.
  Elle décide si une fermeture d'écran rétracte le point ou se tait, et elle est
  lue en plus par la SONDE `isViewingAnyConversation`.

Constat **C8 de l'audit de #21081**, consigné dans le doc-comment de
`bySocket` avec son issue de suivi. #21081 avait fait traverser l'EXCLUSION (la
loi des cercles, par des rooms personnelles) et laissé le REGISTRE derrière —
son commentaire le disait, précisément pour que la phrase « le filtre couvre la
grappe » ne couvre pas par contagion ce qu'elle ne dit pas.

**Latent, pas mesuré** : la production ne déploie qu'une passerelle
(`container_name` fixe, aucun `replicas` — le compte de #21946 : N = 1). Il
s'ouvre quand #9232 monte la seconde.

**Et la sonde n'avait pas trois lecteurs mais CINQ** — `phoneCallDeps`,
`phoneReachabilityDeps`, `localTimeDeps`, `sleepDeps`, `batteryDeps`. Le
doc-comment de #21127 en nommait trois, « mesuré ». Les cinq convergent vers un
seul consommateur réel, `batteryContextReaderOf`, ce qui est ce qui rend le
portage de la sonde tenable — mais la phrase comptait des sites d'import, et
elle en comptait trop peu (leçon 261 : une énumération porte deux affirmations,
et c'est la seconde que personne ne vérifie).

### Décision

#### 1. Le registre vit dans `socket.data`, pas dans un jeu de clés Redis

`SOCKET_VIEWING` (`socketio/viewingDeviceRegistry.ts`). Même arbitrage, mêmes
trois raisons que son jumeau de la frappe (#23598) : le précédent est dans le
dépôt (`disconnectSession.ts`, `socketReachability.ts`), l'état MEURT AVEC LA
SOCKET — donc aucun TTL à aligner, aucune fuite sur un nœud qui tombe — et aucun
espace de noms neuf à allouer (#5102).

#### 2. Deux lectures, deux rooms, choisies par la question

| question | room interrogée | pourquoi celle-là |
|---|---|---|
| QUI regarde `c` | `ROOMS.conversation(c)` | c'est l'ensemble des destinataires de l'annonce ; qui n'y est pas ne reçoit rien |
| un de MES appareils regarde-t-il encore | `ROOMS.user(clé)` | la plus petite room qui réponde — et dans le salon global, la room de conversation contient à peu près toute la grappe (#21124) |

**Une seule lecture par geste.** `viewing:start` en paie UNE, qui sert
l'instantané ET « ce compte regardait-il déjà ? » : deux questions, un savoir,
pris au même instant. Un départ qui referme N écrans en paie UNE, pas N.

#### 3. L'identité se lit dans les ROOMS, jamais dans le sac

Le sac ne porte que des identifiants de conversation ; le lecteur est nommé par
`personalRoomKeyOf`. C'est la règle de `conversationRoomOccupants` et sa raison
vaut mot pour mot : la clé d'un invité de lien est son `Participant.id`, jamais
la valeur de son `X-Session-Token`, que `socket.data` ferait voyager entre les
nœuds.

#### 4. Le registre est un TABLEAU — contrainte de TRANSPORT, mesurée

`@socket.io/redis-adapter@8.3.0` répond à `FETCH_SOCKETS` par
`JSON.stringify({ id, handshake, rooms: [...socket.rooms], data: socket.data })`.
Un `Set` y arrive `{}` : présent, tronqué, MUET. Sa jumelle
`SOCKET_REACHABILITY` en stocke un correctement, parce que `liveSocketsOf` ne
lit que le namespace local — **la forme sérialisable d'une donnée de
`socket.data` dépend de qui la LIT, pas de qui l'écrit.** Un témoin sur deux
instances et un `redis-server` réel garde cette raison, et il prouve les DEUX
moitiés : muet au nœud voisin, intact chez celui qui l'écrit.

#### 5. L'INNOMMABLE est ABSENT du résultat — l'arbitrage INVERSE du voisin

`conversationRoomOccupantKeys` rend `unproven` devant une socket sans room
personnelle lisible ; `clusterViewersOf` la SAUTE. Les deux sont justes parce
que les deux listes n'ont pas le même sens : là-bas une EXCLUSION, dont un
membre innommable est une fuite (« aucune `except` ne peut l'atteindre ») ; ici
une INCLUSION, dont un membre innommable est un point « ici » qui ne s'allume
pas.

> La question à poser à un verdict emprunté à un module voisin n'est pas « quel
> verdict rend-il ? » mais **« sa liste dit-elle qui RECEVRA ou qui ne recevra
> PAS ? »** — c'est le sens de la liste qui décide du sens de l'échec.

#### 6. La carte d'instance RESTE, et elle décide d'abord

| ce qu'on sait | verdict | avant le lot |
|---|---|---|
| un appareil LOCAL regarde | taire la rétractation / nommer | identique — aucune E/S |
| la grappe PROUVE qu'un appareil distant regarde | taire / nommer | **le défaut** |
| la grappe PROUVE que non | rétracter / ne pas nommer | identique |
| la grappe n'a rien prouvé | rétracter / ne pas nommer | identique |
| la grappe PROUVE à TORT (sac périmé) | taire | **PIRE qu'avant**, et ce lot ne le ferme pas |

Deux exemplaires du même savoir dans un dépôt dont la règle est « UNE source de
vérité », et c'est délibéré : la carte est le seul des deux qu'une
indisponibilité de Redis ne retire pas. La fondre aurait régressé le cas
mono-nœud sur panne, c'est-à-dire la seule topologie déployée. Ce qui rend la
dualité tenable est qu'**un SEUL site écrit les deux exemplaires** (`track` /
`untrack`), donc leur divergence est structurellement impossible.

**La dégradation est MONOTONE SUR LES TROIS ÉTATS D'UNE LECTURE** — tenue,
rejetée, non settle : un `unproven` rend exactement le verdict d'avant le lot,
jamais moins. Deux témoins de la suite inter-nœuds l'attestent, et ils RESTENT
VERTS sous la mutation qui remet le registre par processus — c'est leur rôle.

**Elle ne l'est PAS d'une lecture TENUE dont la réponse est fausse**, et la
première rédaction de cette décision écrivait « ce lot ne peut rien casser qui
marchait » comme un absolu. C'est la cinquième ligne du tableau : un sac périmé
— une socket dont la file `inOrder` est bloquée derrière une lecture Mongo en
difficulté, si bien que son `viewing:stop` est enfilé et jamais appliqué — fait
dire « oui » à la grappe, et silence alors les rétractations de ce compte sur
TOUTE la grappe depuis un seul nœud en difficulté. Rien dans ce lot ne l'empêche
structurellement : un sac ne porte pas d'horloge, et **un nœud ne peut pas
écrire le sac d'une socket qu'il n'héberge pas** — limite de la décision 1 qui
n'était écrite nulle part. Suivi : **#23699**.

> **Une monotonie se démontre sur les ÉTATS d'une lecture, pas sur sa justesse.**
> « Fail-open sur l'absence de preuve » et « sûr quelle que soit la réponse »
> sont deux phrases, et c'est la seconde qu'un lecteur retient d'un tableau à
> quatre lignes dont aucune ne dit « et si elle se trompe ? ».

#### 7. `unproven` RÉTRACTE — fail-OPEN, l'inverse de `blockRelatedOf`

Deux cents lignes plus haut dans le même fichier, `blockRelatedOf` se TAIT sur
un doute, et les deux sont justes parce qu'ils ne gardent pas la même chose :
là-bas une CONFIDENTIALITÉ (la liste NOMINATIVE des présents), dont le pire cas
n'est pas borné ; ici une UX, dont le pire cas est un point « ici » resté
allumé chez un pair.

**Et l'arbitrage diffère de celui de #23598 par sa JUSTIFICATION, pas par sa
valeur** — la décision de #23598 demandait précisément de l'instruire à part.
Là-bas le pire cas est borné par les clients, qui périment une pastille
« écrit… » en 15 s. **Ici rien ne le périme** : aucun client n'expire un point
de présence de lui-même.

**Et la première rédaction de cette décision a écrit une seconde prémisse, qui
était FAUSSE** : « un point rétracté en trop se rallume au prochain
`viewing:activity` de son porteur, dans les deux secondes ». Vérifié chez le
client, et c'est faux — `viewing:activity` n'allume AUCUN point. Il ne fait
pulser que ce qui est déjà là (`apps/web/src/components/avatar.tsx` : « Sans
`here`, rien ne pulse »), et son `stir` n'écrit que `activeByConversation` ;
seul `viewing:start` appelle `arrive` et seul l'instantané appelle `replace`.

**Aucune des deux erreurs ne se rattrape donc d'elle-même**, et l'arbitrage doit
se refonder sur deux arguments qui, eux, tiennent :

1. **rétracter est le verdict d'AVANT le lot**, donc le seul qui ne puisse rien
   casser qui marchait ;
2. entre deux erreurs qu'un INSTANTANÉ seul corrige — la prochaine ouverture
   d'écran d'un pair, ou sa reconnexion —, **un point allumé AFFIRME faussement
   qu'une personne regarde**, là où un point éteint se contente de ne rien dire.

> **Un arbitrage de fail-open se justifie par ce qui RATTRAPE l'erreur, donc la
> prémisse à vérifier est un comportement CLIENT — pas un raisonnement
> serveur.** Elle était vérifiable en lisant deux fichiers, et elle a été écrite
> sans l'être, dans la décision même qui reprochait à #23598 d'avoir généralisé
> sa raison.

#### 8. La socket qui pose la question est EXCLUE, et c'est un ENSEMBLE

C'est de la DÉFENSE EN PROFONDEUR, et la première rédaction de cette décision
l'a présentée comme la fermeture d'un symptôme ouvert — ce qu'elle n'est pas.

Le symptôme imaginé : deux appareils du même compte partant ensemble se
verraient regarder l'un l'autre et se tairaient tous les deux, un point allumé
pour toujours. **Il est structurellement impossible, avec ou sans l'exclusion** :
`untrack` vide le sac SYNCHRONEMENT avant que la lecture ne soit émise, donc le
mutisme mutuel exigerait que chaque lecture soit servie avant le `untrack` de
l'autre — une contradiction. Mesuré sur les quatre appelants : aucun n'a besoin
de l'exclusion aujourd'hui.

Ce qu'elle apporte reste réel : elle rend la propriété STRUCTURELLE au lieu de
la déduire d'un ORDRE qu'aucun témoin ne nomme et qu'un lot voisin peut changer.
Un ENSEMBLE et non une socket, parce que le chemin du membre parti rétracte
plusieurs appareils en un geste. Elle est éprouvée au niveau du MODULE, et le
témoin du handler qui portait son nom dit désormais ce qu'il prouve vraiment —
il reste VERT si on retire l'exclusion.

> **Une défense en profondeur décrite comme la fermeture d'un défaut rend la
> décision irrévisable pour qui vient après** : il ne saura pas qu'il peut la
> retirer, ni ce qu'il perdrait. Le coût n'est pas le paramètre, c'est la phrase.

#### 9. La sonde devient PLURIELLE et asynchrone

`isViewingAnyConversation(userId, conversationIds)`. Les deux formes sont des
conséquences du même fait. PLURIELLE parce que son unique consommateur réel —
`batteryContextReaderOf` — demande « ce lecteur regarde-t-il l'un des
tête-à-tête qu'il partage avec l'émetteur ? » : posée conversation par
conversation, elle coûterait une lecture de grappe par identifiant pour un
savoir que la MÊME lecture rend d'un coup. ASYNCHRONE parce qu'aucune lecture de
grappe ne l'est. Sa lecture part AVEC les deux lectures de base de `contextOf` au lieu d'après
elles — la sonde est posée par LECTEUR d'un éventail, donc sa latence se paie
autant de fois qu'il y a de lecteurs.

**Et c'est ce parallélisme qui a exigé un `.catch` au site d'appel.** Le `catch`
de `batteryContextReaderOf` rend `NOTHING` pour les TROIS champs : un rejet de
la sonde y emporterait `lastExchangeAt` et `awaitingReply`, deux faits qu'elle
n'a pas calculés. Avant le lot la sonde était un accès de carte SYNCHRONE placé
APRÈS le `Promise.all` — elle ne pouvait pas les toucher. Son doc-comment dit
« ne rejette pas » : pratiquement vrai, structurellement non garanti, son
`io.in` n'étant pas gardé synchroniquement. La doctrine du module voisin — « un
verdict fail-closed ne couvre que les issues qu'une promesse A » — s'applique à
elle-même.

#### 10. La course bornée a un cœur, `boundedRoomRead.ts`

Troisième module de la famille à en avoir besoin. Ce qui n'y déménage PAS est
délibéré : l'ÉCHÉANCE de chaque famille (leur égalité de 1 s est une
coïncidence de mesure, pas un invariant — un défaut partagé en ferait un
invariant par accident) et la COMPOSITION de son verdict, qui est ce qui diffère
d'une famille à l'autre et ce qu'un futur lot ira chercher chez elle.
`typingDeviceRegistry` (#23598) a été exempté le temps d'un cycle, pour une
raison de manœuvre et non un arbitrage — son fichier était écrit par une branche
VIVANTE, et le lot qui n'a rien écrit cède le fichier (#5243). Cette branche a
fusionné pendant ce cycle, donc la raison est tombée et il a rejoint le cœur
dans le même lot (#23693, fermée). **Il ne reste qu'UN site de la course dans la
passerelle.**

### Alternatives rejetées

- **Un jeu de clés Redis `viewing:<c>:<u>` à TTL.** Fuite sur un nœud qui tombe,
  TTL à aligner sur une péremption client qui n'existe pas (voir la décision 7),
  et un espace de noms de plus.
- **Une room dédiée `viewing:<c>`.** Elle rendrait la lecture de `viewersOf`
  beaucoup plus petite que la room de conversation. Rejetée : elle n'évite pas le
  sac (il faut toujours nommer le lecteur, et son identité vit dans les rooms),
  elle alloue un espace de noms, et le coût qu'elle économise est payé une fois
  par ouverture d'écran sur un chemin qui fait déjà quatre lectures de base.
  À reprendre si le relevé de #21082 se dégrade à deux nœuds.
- **Retirer les deux cartes d'instance au profit des seules lectures.** Voir la
  décision 6 : la forme la plus propre et la moins disponible.
- **`serverSideEmit` avec acquittement**, qui demanderait à chaque nœud son index
  de regards en un aller-retour et rendrait l'énumération de #23692 gratuite.
  Rejetée : elle introduirait une SECONDE mécanique de lecture de grappe dans une
  famille qui en a une, pour fermer une limite déclarée dont le coût est connu.
- **Faire de `emitRoomSnapshots` une lecture par conversation de la socket.** Son
  coût croît avec l'APPARTENANCE, l'inverse de l'arbitrage de
  `conversationRoomOccupants`. La limite est déclarée et suivie : **#23692**.

### Conséquences

- `viewing:start` paie une lecture de grappe ; sa fermeture une ; un départ une,
  quel que soit le nombre d'écrans. Zéro quand le savoir local suffit à répondre
  « oui ».
- La sonde paie une lecture par LECTEUR d'un éventail de batterie, concurremment
  avec les deux lectures de base de ce lecteur, et zéro quand le lecteur regarde
  déjà depuis ce nœud. À un nœud, l'adaptateur s'arrête à `numSub <= 1` : la
  lecture est locale (~65 µs d'aller-retour, relevé de #21082).
- **L'instantané de RECONNEXION paie une lecture par conversation candidate**,
  et cette boucle était synchrone avant le lot. Elles partent en PARALLÈLE
  (`Promise.all`) : en série, N échéances d'une seconde se suivaient, à
  l'intérieur de la file `inOrder` du socket qui vient de s'authentifier — tout
  `viewing:start` qu'il envoie attend derrière. `occupied` n'est borné que par
  le nombre de ses fils qui ont un lecteur local.
- **`viewing:activity` ne paie RIEN** : le pouls de deux secondes (#9061) est le
  chemin le plus fréquent de ce handler, et il ne touche aucune lecture de
  grappe. Vérifié, pas supposé.
- **Le registre d'une socket n'a aucun plafond, et il voyage maintenant.** Son
  frère `pendingBySocket` est plafonné à 3 avec la raison qui vaut ici mot pour
  mot (« un écran n'affiche qu'une conversation à la fois »). L'accumulation
  fonctionnelle est antérieure au lot ; ce qui est NEUF est qu'une liste
  contrôlée par le client est sérialisée sur Redis à chaque lecture de grappe
  touchant une room de cette socket. Plafonner le seul sac ferait DIVERGER les
  deux exemplaires, donc les deux se plafonnent ensemble : **#23700**.
- Échéance de 1 s, redéclarée avec sa raison.
- La référence de socket vit dans l'entrée du registre, avec exactement sa durée
  de vie : `untrack` la retire au départ de la socket.
- **La famille n'est pas close** : #23600 (la carte des partages en direct) est
  de la même forme, et son `unproven` s'instruit à part.
- **Ce que l'audit adversarial a trouvé et que ce lot ne ferme pas** : #23699
  (un sac périmé n'a pas d'horloge), #23700 (le registre n'a pas de plafond) et
  #23701 (le `handshake` complet — donc le JWT et le jeton de session de chaque
  socket — voyage en clair sur le pub/sub Redis à chaque `fetchSockets`
  inter-nœuds ; antérieur au lot, dont la contribution est la FRÉQUENCE et le
  choix de la room de conversation).

Journal : `tasks/realtime-sync-audit-2026-12-13-cycle283-23599.md`.
