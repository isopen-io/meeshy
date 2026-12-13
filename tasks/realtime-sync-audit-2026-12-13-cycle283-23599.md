# Cycle 283 — le registre des regards se lit sur la grappe, et l'innommable y est ABSENT (#23599)

## D'où vient ce lot

Du commentaire qui le nommait. Le cycle 282 (#23598) a partagé le registre de
la FRAPPE et sa décision a nommé les deux suivants de la famille, en posant une
condition : « ils peuvent s'adosser à ce module, **mais pas sans instruire leur
propre arbitrage d'`unproven`** — celui-ci vaut parce que le pire cas est borné
par les clients ».

C'est exactement là que ce lot a travaillé, et la condition n'était pas
rhétorique : **l'arbitrage se trouve identique en valeur et différent en
justification**, et la justification de #23598 est fausse ici. Voir § 3.

## Le défaut

`ConversationViewingHandler.bySocket` / `byConversation` sont des `Map`
d'INSTANCE. À deux nœuds :

- `viewing:snapshot` (`alreadyHere`) — la seule chose qui apprend à un pair qui
  ouvre son écran que quelqu'un est déjà là — omettait les lecteurs hébergés
  ailleurs ;
- la SONDE `isViewingConversation` répondait « pas ici » pour eux, et elle
  décide du contexte « en conversation » des éventails de batterie, d'appel, de
  joignabilité, d'heure locale et de sommeil ;
- une fermeture d'écran rétractait le point d'un compte dont un AUTRE appareil,
  connecté ailleurs, le tenait encore.

Constat C8 de l'audit de #21081, LATENT : la production ne déploie qu'une
passerelle (N = 1).

## Ce que le lot fait

Le registre vit aussi dans `socket.data` — un TABLEAU, parce que le sac traverse
`JSON.stringify` — et deux lectures bornées le relisent : la room de la
CONVERSATION pour « qui regarde », la room PERSONNELLE pour « un de mes
appareils regarde-t-il encore ». **Une seule lecture par geste**, quel que soit
le nombre d'écrans refermés ou de conversations interrogées.

La carte d'instance reste et décide d'abord ; un `unproven` rend exactement le
verdict d'avant le lot. Détail et alternatives rejetées :
`services/gateway/decisions/2026-12-13-le-registre-des-regards-vit-dans-socket-data-et-l-innommable-y-est-absent-23599.md`.

## Les trois choses que ce lot a apprises

### 1. Un verdict emprunté à un module voisin s'emprunte par le SENS de sa liste

`conversationRoomOccupantKeys` existait déjà, il lit la même room, il résout la
même identité, et il rend `unproven` devant une socket sans room personnelle
lisible. Le réemployer tel quel était tentant — et faux.

Sa raison est écrite chez lui : « aucune `except` ne peut l'atteindre, donc rien
ne garantirait que la loi la tait ». C'est la raison d'une **EXCLUSION**. La
liste de ce lot est une **INCLUSION** : une socket innommable y est un point
« ici » qui ne s'allume pas, jamais une fuite. Rendre `unproven` y aurait jeté
l'instantané ENTIER — tous les présents — pour une socket que la production rend
impossible (`admitPersonalRooms`, #20817).

> **La question à poser à un verdict emprunté n'est pas « quel verdict
> rend-il ? » mais « sa liste dit-elle qui RECEVRA ou qui ne recevra PAS ? »** —
> c'est le sens de la liste qui décide du sens de l'échec, et deux modules qui
> lisent la même room peuvent devoir échouer à l'opposé.

### 2. Une analogie d'arbitrage se vérifie sur le MÉCANISME qui borne le pire cas

#23598 arbitre `unproven` en fail-OPEN et le justifie ainsi : « le pire cas est
une pastille fantôme que les trois clients périment seuls en 15 s ». Ce lot
arbitre pareil — et **cette justification-là est fausse ici** : aucun client ne
périme un point de présence de lui-même. Le symptôme non borné n'est donc pas
celui que l'analogie désigne. Il s'inverse :

| ce qu'on choisit | #23598 (frappe) | #23599 (regard) |
|---|---|---|
| taire sur un doute | pastille fantôme, périmée en 15 s | **point allumé pour toujours, sans recours** |
| rétracter sur un doute | pastille perdue, rendue à la frappe suivante | point perdu, rendu au pouls suivant (2 s) |

Le verdict se trouve identique parce que l'autre branche est pire **des deux
côtés**, pas parce que les deux situations se ressemblent.

> **Une valeur d'arbitrage qui se reproduit n'a pas forcément reproduit sa
> raison.** La condition posée par la décision de #23598 — « pas sans instruire
> votre propre `unproven` » — est ce qui a forcé à chercher, et elle a trouvé.
> Un lot qui aurait répondu « même famille, même arbitrage » serait arrivé au
> bon code avec un commentaire faux, c'est-à-dire avec le piège exact que
> #23600 désarmerait ensuite dans le mauvais sens.

### 3. Un lot qui partage un registre doit chercher le symptôme qu'IL introduit

L'exclusion de la socket qui pose la question n'est pas une optimisation : sans
elle, deux appareils du même compte qui partent ensemble se verraient regarder
l'un l'autre et se tairaient **tous les deux**. Un point allumé pour toujours —
un symptôme qui n'existait pas avant le lot.

L'ordre du code l'évitait déjà (`untrack` vide le sac avant toute lecture), et
c'est précisément ce qui rend le piège vraisemblable : la propriété tenait, par
un ordre qu'aucun témoin ne nommait. Elle est désormais structurelle, par un
paramètre REQUIS — et un ENSEMBLE, parce que le chemin du membre parti rétracte
plusieurs appareils en un geste.

## Deux comptes corrigés en passant

- **La sonde a CINQ importateurs, pas trois.** Le doc-comment de #21127 en
  nommait trois, « mesuré » — il comptait des sites d'import et en comptait trop
  peu (`sleepDeps` et `batteryDeps` manquaient). Les cinq convergent vers un
  unique consommateur, `batteryContextReaderOf`, et c'est ce qui rend le portage
  de la sonde tenable : la correction du compte ne change pas l'arbitrage, elle
  change ce qu'on croit avoir vérifié. Leçon 261.
- **Le repère de `redis-server-suite.ts` annonçait « TROIS suites ».** Elles
  sont ONZE à importer le helper (`grep -rln describeWithRedisServer
  services/gateway/src`, moins le helper et son cliquet, le 2026-12-13 — celle
  de ce lot comprise). Le fichier dit lui-même que son tableau est « un REPÈRE,
  pas un inventaire qui fait foi » et que la population se dérive de l'import —
  mais un compte faux en première ligne se lit comme un inventaire. La phrase ne
  porte plus de nombre nu : elle porte la COMMANDE qui le rend.

## Gates

- `npx tsc --noEmit` : 0.
- Suites du regard, de la batterie, de la présence, du manager, de la frappe,
  des occupants : **59 suites / 1 009 témoins** verts avant l'ajout des nouveaux.
- Nouveaux témoins : **30** — 16 sur le module, 11 inter-nœuds, 3 sur deux
  instances Socket.IO INDÉPENDANTES et un `redis-server` RÉEL.
- **ROUGE PROUVÉ** : sous la mutation qui remet le registre par processus
  (`viewersOf` local, `isHere` local, sonde locale, `retract` local),
  **6 des 11** témoins inter-nœuds tombent. Les 5 autres attestent par
  construction le comportement d'AVANT le lot — dégradation monotone, fail-open,
  sonde sans handler — donc ils DOIVENT rester verts, et ils le restent. Sous la
  mutation du seul `viewersOf`, **3 tombent**.
- Cliquets, balayages et gardes : **164 suites / 1 340 témoins** verts.

## Ce qui reste, nommé

- **#23692** — l'énumération des conversations candidates à l'instantané de
  reconnexion reste locale, par décision mesurée (son coût croîtrait avec
  l'appartenance). Raison écrite sur place.
- **#23693 est FERMÉE dans ce lot, et c'est la fusion de `dev` qui l'a
  permis.** La course bornée de `typingDeviceRegistry` avait été laissée en
  place pour une raison de manœuvre — son fichier était écrit par une branche
  VIVANTE, et le lot qui n'a rien écrit cède le fichier (#5243). Cette branche a
  fusionné pendant le cycle ; la raison est tombée, et le troisième site a
  rejoint le cœur. **Il n'en reste qu'UN dans la passerelle.**

  > Une exemption de manœuvre PÉRIME, et rien ne le signale : elle est écrite
  > comme une décision et elle n'en est pas une. Un lot qui en pose une gagne à
  > la relire quand il fusionne `dev` — c'est le seul moment où son unique
  > condition change.
- **#23600** — la carte des partages en direct, même forme, `unproven` à
  instruire à part : un partage de position non rejoué n'a pas de pouls qui le
  rattrape dans les deux secondes.
