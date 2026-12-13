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

### 3. Rendre vivante une garde MORTE n'est pas un no-op

C'est le constat le plus grave de l'audit adversarial du lot, et le lot l'avait
livré.

`retractViewingForDepartedMember` — l'extinction de l'état serveur quand un
compte cesse d'être membre — portait depuis #16654 la ligne
`if (this.isHere(userId, conversationId)) return;`. **Elle était VACUEMENT
FAUSSE** : `socketIds` est l'ensemble EXACT des sockets locales de ce compte qui
regardaient ce fil, les trois lignes du dessus venaient de les retirer toutes,
donc la carte d'instance ne pouvait que répondre « non » et la diffusion partait
TOUJOURS.

Le lot a fait de cette lecture une lecture de GRAPPE. Elle a dit « oui » pour la
première fois de sa vie — et l'extinction d'un NON-MEMBRE est redevenue
COOPÉRATIVE, c'est-à-dire exactement ce que #16654 était venu supprimer (son
commentaire, dix lignes plus haut : « sans aucune coopération de personne »).

> **Avant d'étendre la portée d'une lecture, demander ce que son site d'appel
> ferait de la réponse qu'elle ne pouvait pas rendre.** Une garde morte ne
> ressemble pas à une décision à prendre : elle ressemble à du code qui marche.

Et la distinction que le lot avait manquée est celle des DEUX questions : une
fermeture d'écran demande « ce COMPTE regarde-t-il encore ? », et un autre
appareil la rend « oui » — la présence est un signal par UTILISATEUR. Une fin
d'appartenance ne demande pas cela : ce compte n'a plus le DROIT d'être là, donc
ce qu'un de ses appareils tient ouvert est la raison d'éteindre, pas de se
taire.

### 4. Le symptôme que le lot croyait fermer n'avait jamais été ouvert

La première rédaction de la décision présentait `exceptSocketIds` comme la
fermeture d'un symptôme NEUF : deux appareils partant ensemble qui se taisent
l'un l'autre. **Mesuré sur les quatre appelants : structurellement impossible,
avec ou sans l'exclusion.** `untrack` vide le sac SYNCHRONEMENT avant que la
lecture ne soit émise, donc le mutisme mutuel exigerait que chaque lecture soit
servie avant le `untrack` de l'autre — une contradiction.

L'exclusion reste bonne (elle rend structurel un ordre qu'aucun témoin ne
nomme), et le témoin qui portait son nom **restait VERT si on la retirait**.

> **Une défense en profondeur décrite comme la fermeture d'un défaut rend la
> décision irrévisable pour qui vient après** : il ne saura pas qu'il peut la
> retirer, ni ce qu'il perdrait. Le coût n'est pas le paramètre, c'est la
> phrase.

### 5. Un arbitrage de fail-open se justifie par ce qui RATTRAPE l'erreur — et c'est un fait CLIENT

La décision écrivait : « un point rétracté en trop se rallume au prochain
`viewing:activity` de son porteur, dans les deux secondes ». **FAUX**, et
vérifiable en lisant deux fichiers du web : `viewing:activity` n'allume aucun
point, il fait pulser ce qui est déjà là (`avatar.tsx` : « Sans `here`, rien ne
pulse »), et son `stir` n'écrit que `activeByConversation`. Seul
`viewing:start` appelle `arrive`, seul l'instantané appelle `replace`.

Donc **aucune des deux erreurs ne se rattrape d'elle-même**, et l'arbitrage a dû
se refonder : rétracter est le verdict d'AVANT le lot (donc le seul qui ne casse
rien qui marchait), et entre deux erreurs qu'un instantané seul corrige, un
point allumé AFFIRME faussement qu'une personne regarde là où un point éteint
ne dit rien.

Le même fait a retourné une autre décision du lot : `wasHere` ne consulte plus
la grappe. Taire une annonce « redondante » ne gagne RIEN — `arrive` est une
insertion dans un ENSEMBLE, donc un doublon est un no-op exact — et perd une
annonce que rien ne rattrape.

> La leçon de ce cycle était « une valeur d'arbitrage reproduite n'a pas
> forcément reproduit sa raison ». Le lot l'a écrite, puis a produit sa propre
> raison SANS LA VÉRIFIER, dans le même commit. Écrire une règle ne l'applique
> pas au lot qui l'écrit.

### 6. Et la monotonie se démontre sur les ÉTATS d'une lecture, pas sur sa justesse

Le tableau du verdict avait quatre lignes et aucune pour « la grappe prouve à
TORT ». Un sac périmé — une socket dont la file `inOrder` est bloquée, si bien
que son `viewing:stop` est enfilé et jamais appliqué — fait dire « oui » à la
grappe, et silence les rétractations de ce compte sur TOUTE la grappe depuis un
seul nœud en difficulté. « Ce lot ne peut rien casser qui marchait » était donc
écrit comme un absolu et ne l'est pas. Cinquième ligne ajoutée, suivi #23699.

## Ce que l'audit adversarial a rendu, et ce qu'il a coûté

Six constats, dont **un bloquant** (§ 3) et **deux affirmations fausses du lot**
(§ 4, § 5). Les quatre autres sont dans le lot : le `.catch` de la sonde (un
rejet emportait `lastExchangeAt` et `awaitingReply`, deux faits qu'elle ne
calcule pas), l'instantané de reconnexion passé en `Promise.all` (N échéances
d'une seconde se SUIVAIENT, dans la file du socket qui s'authentifie), le `data`
du double rendu REQUIS (l'interdiction que le port énonce ne valait pas sur le
seul double qui existe), et la trace qui nomme sa cause (`enhancedLogger` rend
`{}` pour un `Error`).

Trois constats ne sont pas dans le lot et ont leur issue : **#23699** (un sac
périmé n'a pas d'horloge), **#23700** (le registre n'a aucun plafond, dans ses
deux exemplaires), **#23701** (le `handshake` complet — donc le JWT et le jeton
de session — voyage en clair sur le pub/sub Redis à chaque `fetchSockets`
inter-nœuds ; antérieur au lot, vérifié dans l'adaptateur installé et dans le
lecteur de la passerelle).

**Et un double infidèle est tombé en réparant le lot** : le harnais de
`batteryContext` portait l'ANCIENNE signature de la sonde — unitaire et
synchrone — en restant vert, parce que `Promise.all` accepte un non-thenable et
qu'un tableau d'UN élément se stringifie en cet élément. Les deux infidélités
s'annulaient ; la seconde aurait menti dès qu'une paire partage deux
tête-à-tête. **Un double qui porte une signature périmée peut rester vert pour
des raisons qui ne sont pas la justesse.**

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
- **ROUGE PROUVÉ**, deux fois. Sous la mutation qui remet le registre par
  processus, les témoins inter-nœuds du défaut tombent ; ceux qui attestent le
  comportement d'AVANT le lot restent verts, et c'est leur rôle. Sous la
  mutation qui REJOUE la régression du § 3 — consulter les appareils pairs
  depuis la fin d'appartenance — le témoin « une FIN D'APPARTENANCE éteint le
  point même si un appareil distant tient l'écran ouvert » tombe seul.
- **Suite ENTIÈRE de la passerelle, en trois tranches comme la CI** :
  3 503 suites vertes sur 3 511, 49 492 témoins. Les 8 rouges sont les sept
  suites des binaires absents du conteneur (`heif-convert`, `jpegtran`,
  `avifenc` — discriminant joué, les trois ABSENTS) plus
  `tsc-never-loaded-tests-ratchet`, **VERT relancé seul** (151 s) — l'espèce 6
  du `CLAUDE.md`.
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
