# 2026-11-28 — Une socket porte UNE identité (#20826)

**Date** : 2026-11-28 · **Branche** : `claude/exciting-planck-5wcfae` · **Issue** : #20826

**À la suite de** : l'audit adversarial lancé pendant #20817, qui a trouvé ce
défaut dans la même famille (le cycle de vie d'une socket) et dans le même
fichier. Deuxième lot du même cycle de routine, et le premier des deux dont le
défaut est **VIVANT en production**.

## Le défaut

`CLIENT_EVENTS.AUTHENTICATE` est écouté **inconditionnellement, pour toute la
vie d'une socket**, sans jamais vérifier qu'elle est déjà authentifiée. Et
`_registerUser` est clé de TROIS façons, dont aucune n'est « une identité par
socket » :

| carte | clé | effet d'une seconde identité |
|---|---|---|
| `connectedUsers` | compte / participant | **AJOUTE** une entrée |
| `socketToUser` | socket | **ÉCRASE** |
| `userSockets` | compte / participant | nouvel ensemble ; **l'ancien garde le socket** |

Aucune étape ne désinscrit la précédente, et `handleDisconnection` résout la
socket vers UNE clé (`socketToUser.get`) : il ne peut nettoyer que la DERNIÈRE.

La première identité reste donc dans `connectedUsers` et `userSockets` avec un
identifiant de socket **MORT**, pour toute la vie du process :

- **« en ligne » pour tous ses amis** — `PresenceForeground.isPresent` parcourt
  `socketsOf(alice)`, n'y trouve rien de caché, et rend `true` indéfiniment ;
- **tout ce qui lui est adressé est DÉTRUIT en silence** —
  `io.to(ROOMS.user(…))` n'atteint aucune socket vivante, et `reachableHere`
  (`connectedUsers.has(queueKey)`) la croit joignable, donc la file hors ligne
  n'enfile RIEN. Ni émission, ni entrée de file, **rien à rejouer** : c'est la
  « perte sèche » que `socketReachability` et `join-user-conversations`
  existent pour empêcher ;
- **ça ne se répare jamais** — au départ d'une socket ULTÉRIEURE,
  `remainingSockets` contient encore le socket mort, donc
  `hasRemainingSockets` est vrai et le nettoyage retourne tôt ;
- et la bascule répétée fait croître `connectedUsers` / `userSockets` **sans
  borne depuis une seule socket**.

Mesuré par moi avant d'écrire une ligne : `_registerUser` ne porte aucune
vérification de liaison, `socketToUser.set(socket.id, key)` écrase, et
`handleDisconnection` lit `socketToUser.get`. Aucun client livré n'émet
`authenticate` (#20791) — le canal est donc joignable depuis une console, ce
dont dispose **tout utilisateur authentifié**.

## Ce que l'issue prescrivait, et le trou de sa prescription

L'issue propose « faire échouer `_registerUser` fail-closed sur une socket qui
porte déjà une autre clé ». **Ce serait TROP TARD**, et c'est le cœur du lot.

Les deux portes joignent les rooms — personnelles, conversations, appareil
E2EE — **AVANT** d'inscrire. Une garde posée sur l'INSCRIPTION laisserait donc
la socket d'Alice **dans les rooms de Bob**, à recevoir ses messages : un défaut
pire que celui qu'on corrige, et de la même famille que le défaut d'origine
(une garde posée là où elle se lit bien, pas là où la donnée part).

> **La question à poser à une garde d'admission n'est pas « refuse-t-elle ? »
> mais « qu'est-ce qui a DÉJÀ eu lieu quand elle refuse ? »** — et elle se
> répond en lisant la porte depuis son début, pas depuis le site qu'on vient de
> corriger. C'est la leçon du cycle 124 (« un champ de service qui DÉCLARE une
> restriction ne la fait pas respecter ») déplacée de la charge d'une
> notification à l'ordre d'une fonction.

La loi est donc appelée **dès que la clé est connue** : sur la porte inscrite
juste après `jwt.verify` — avant toute lecture de base — et sur la porte
invitée juste après la lecture de la ligne `Participant`. Dans les deux cas
avant la première jonction.

## Le refus ne déconnecte pas, et c'est une décision

Couper la socket punirait la **PREMIÈRE** identité pour un message que seul un
client fabriqué envoie. Le refus laisse la session d'Alice intacte et nie la
bascule : fail-closed sur ce qui compte — la seconde identité n'obtient ni room,
ni inscription, ni présence — et le moins destructeur sur le reste. Le code
`SOCKET_IDENTITY_BOUND` est inerte chez les trois clients, comme
`ROOMS_UNAVAILABLE` (#20817) : il existe pour qu'un client fabriqué ne confonde
pas un refus avec un succès silencieux.

La ré-auth du **même** compte sur le même socket reste permise — le doc-comment
de `_registerUser` la nomme (« handshake puis `authenticate` manuel »), et un
témoin la garde.

## Le témoin de SOURCE, et pourquoi les témoins de comportement ne suffisent pas

Les sept témoins de comportement exercent les DEUX portes qui existent. Ils ne
disent rien d'une TROISIÈME — l'affirmation qu'une énumération écrite à la main
ne peut pas porter (leçon 261). `socket-identity-binding-guard.test.ts` relève
donc les portes **sur le fichier** (`private async _authenticate…`) et vérifie,
pour chacune, que l'appel à la loi PRÉCÈDE la première jonction.

Il porte son témoin de non-vacuité d'abord — *une garde négative dont le relevé
rend `[]` reste verte* — et la propriété qu'il tient est un ORDRE, pas une
présence : le déplacement de l'appel sous le premier `join` le fait tomber là où
« la porte appelle la loi » resterait vert.

## Preuve

| mutation | témoins qui tombent |
|---|---|
| la loi retirée des deux portes | **6** |
| la loi DÉPLACÉE après la première jonction (porte JWT) | **2**, nommés : « chaque porte appelle la loi AVANT sa première jonction » et « ne joint AUCUNE room de la seconde identité » |

Le compte n'est pas la mesure — la LISTE l'est (leçon du cycle 221). Sous la
seconde mutation, les cinq autres témoins d'identité restent VERTS **à juste
titre** : l'inscription est toujours refusée, seule la propriété de room casse.
Deux témoins indépendants tiennent donc la même propriété, et l'un des deux
protège en plus une porte future.

| gate | verdict |
|---|---|
| `npx tsc -p tsconfig.json --noEmit` (sans pipe) | **0 erreur** |
| `AuthHandler.identity-rebind.test.ts` | 7 verts |
| `socket-identity-binding-guard.test.ts` | 3 verts |
| `AuthHandler*` + identité + porte d'émission + budget + balayages | 21 suites, 192 verts |

## Le piège de harnais qui a coûté une heure, et qui est une leçon

Le dernier témoin du fichier échouait **en suite complète** et passait **sous
`-t`**. Cause : `handleManualAuthentication` limite les tentatives par ADRESSE
ATTESTÉE et **retombe sur `socket.id`** quand le handshake n'en porte pas — ce
qui est le cas de tout double. Le limiteur étant un **singleton de MODULE**,
réutiliser `'socket-123'` d'un témoin à l'autre fait partager UN seau de
10/min : au cinquième témoin, l'authentification est refusée en
`RATE_LIMIT_EXCEEDED`, et la suite devient dépendante de l'ORDRE.

En production un `socket.id` est unique. Le double l'est désormais aussi.

## Ce que ce lot a dû payer, et refusé de payer

`AuthHandler.ts` a franchi son plafond (1 006 lignes) pour la **deuxième fois du
même cycle de routine**. La doctrine a DÉMÉNAGÉ dans
`socket-identity-binding.ts` plutôt que d'être supprimée — 998 lignes — mais
deux lignes séparent désormais ce fichier du rouge, et **le prochain lot
repartira de là**.

Le découpage par responsabilité que le fichier réclame n'est PAS fait ici :
déplacer `_registerUser` touche la composition de joignabilité et la transition
de présence 0→1, c'est-à-dire exactement les trois régressions que #16687 avait
identifiées comme le coût de toucher à l'inscription. Le faire sous la pression
d'un budget, dans le même commit qu'une garde d'identité, est la façon de les
reproduire. **C'est une issue : #20842.**

## L'audit adversarial a trouvé que le lot ne fermait PAS son propre défaut

Et c'est le fait le plus important de ce journal. **Le premier jet de la loi
était un `check-then-act`** : elle lisait `socketToUser`, une carte que seule
la FIN de la porte écrit (`_registerUser`, après quatre à sept `await`). Deux
authentifications CONCURRENTES sur la même socket passaient donc toutes les
deux la garde — `bound === undefined` pour les deux — joignaient toutes les
deux leurs rooms, et inscrivaient toutes les deux.

**La fenêtre n'avait pas à être cherchée** : `MeeshySocketIOManager` appelle
`handleTokenAuthentication(socket)` **sans `await`**, puis enregistre
l'écouteur `authenticate` synchroniquement juste après. Vérifié sur place.

> **Un lot qui AFFIRME une propriété que son code ne tient pas est pire qu'un
> lot absent** : « une socket porte UNE identité » était écrit dans le module,
> dans le journal et dans l'en-tête des témoins, et la propriété était fausse
> sous entrelacement. C'est la famille du cycle 124 — *un champ qui DÉCLARE une
> restriction ne la fait pas respecter* — appliquée à une LOI, par son auteur.

**Reproduit par un témoin avant de corriger** (`REFUSE une seconde porte
CONCURRENTE`) : deux entrées dans `connectedUsers` pour une socket. La liaison
est désormais RÉCLAMÉE à la décision, sur `socket.data`, sans aucun `await`
entre la lecture et l'écriture — et `socket.data` meurt avec la socket, donc
aucune carte à nettoyer et aucune liaison fantôme.

### Le témoin de course a été VERT avant d'être juste, et pour une raison de harnais

Son premier jet posait `jwt.verify` par `mockReturnValue` juste avant chaque
appel. Or `handleManualAuthentication` attend le limiteur de débit **avant**
d'atteindre `jwt.verify` : la porte suspendue là décodait avec la valeur que la
porte SUIVANTE venait de poser, et s'authentifiait **sous l'identité de
l'autre**. Résultat mesuré : deux `authenticated` pour une seule identité, et
un témoin de concurrence vert qui n'exerçait rien.

> **Un double qui porte UNE valeur introduit une dépendance à l'ordre que le
> témoin de concurrence ne peut pas voir.** Les doubles DISPATCHENT désormais
> par appel — le jeton porte son identité, la lecture de compte sert la ligne
> qu'on lui demande — et l'ordre d'exécution ne décide plus du verdict. C'est la
> seconde fois dans ce lot qu'un état partagé de harnais produit un faux
> verdict (voir le seau de débit ci-dessus) : les deux sont la même famille.

## Les trois mutations qui rendaient le balayage VERT, et ce qu'elles ont changé

L'audit a cassé le balayage de source de TROIS façons, toutes mesurées :

| mutation | verdict d'avant | cause |
|---|---|---|
| la loi mise en COMMENTAIRE | **3/3 verts** | recherche par sous-chaîne, commentaires inclus — la leçon de #20808 rejouée |
| une TROISIÈME porte sans loi | **vert** | les corps étaient tranchés jusqu'à la déclaration suivante, sinon l'EOF : le « corps » de la porte invitée contenait tout le reste de la classe, et la loi d'une AUTRE méthode la créditait |
| cette porte joignant par `admitDeviceRooms(` | **vert** | `JOIN_VERBS` était une liste tenue à la MAIN, donc en retard par construction — et un verbe hors liste rendait le témoin d'ORDRE vide pour TOUTES les portes |

Réparé en changeant la PROPRIÉTÉ mesurée, pas en allongeant les listes :

- la source est **dépouillée** (`blankOutNonCode`, réutilisé du balayage voisin) ;
- les corps sont découpés à l'accolade **appariée**, et un témoin l'atteste ;
- les sites sont **ceux qui appellent `_registerUser`** — « qui inscrit une
  identité ? », la propriété qui compte — et non ceux qui portent un nom
  convenu : les deux coïncidaient par accident, et un futur `_registerUser`
  appelé d'ailleurs échappait au cliquet tout en étant exactement le défaut ;
- la jonction se reconnaît à un **MOTIF** (`socket.join`, ou un verbe
  `join…`/`admit…`), pas à un lexique ;
- un cinquième témoin interdit au témoin d'ordre de devenir **VIDE** en
  silence.

Les trois mutations de l'audit rendent désormais rouge, rejouées une à une.

## Pourquoi il n'y a PAS de second verrou dans `_registerUser`

L'en-tête des témoins en annonçait un. **Il n'existait pas** — l'audit l'a
mesuré, et c'est la faille documentaire la plus coûteuse d'un lot : une phrase
qui annonce une défense absente est pire que le silence, et c'est elle qui a
rendu la course invisible, puisqu'un second verrou synchrone l'aurait fermée.

Il n'a pas été ajouté, et la raison est écrite sur place : la réclamation étant
synchrone, un tel verrou est **inatteignable par l'API publique**, donc
intestable sans élargir l'API de production pour un témoin — ce que le dépôt a
déjà tranché en sens inverse (#20440). La défense d'un chemin FUTUR est portée
par le balayage, et c'est mesuré : sous la mutation « troisième porte sans
loi », il rougit **même avec** un verrou posé dans `_registerUser`.

## Les trois corrections mineures de l'audit, toutes appliquées

- **Un identifiant de compte sortait en CLAIR dans le journal.** Le champ
  s'appelait `bound`, qui n'est pas dans `PII_FIELDS` : il échappait au
  rédacteur, à côté de voisins immédiats du même fichier qui, eux, sont hachés.
  Renommé `userId`.
- **Le refus journalisait en `error`.** C'est un refus ATTENDU d'un client
  fabriqué, et le seau d'authentification en autorise dix par minute : passé en
  `warn`.
- **`SOCKET_IDENTITY_BOUND` n'était documenté que côté serveur.** Il l'est
  désormais dans `ErrorEventData` (`packages/shared`), le fichier que les trois
  clients lisent, comme `ACCOUNT_DELETED` et `UPGRADE_REQUIRED`.

Et une affirmation corrigée plutôt que défendue : **« le refus ne déconnecte
pas » ne valait que du REBIND.** Une créance invalide présentée sur une socket
déjà liée tombe sur les refus existants de sa porte, qui coupent — un
`sessionToken` inconnu, un `jwt.verify` qui lève. C'est auto-infligé (seule la
socket d'Alice peut émettre sur la socket d'Alice), et le rendre muet pour une
socket déjà liée est une amélioration possible, pas un invariant de ce lot. Le
doc-comment le dit maintenant.

## Ce que ce lot ouvre

- **#20842** — `AuthHandler.ts` vit collé à son plafond, et chaque lot paie en
  abrégeant ce qui prouve.
