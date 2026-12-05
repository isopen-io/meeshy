# Cycle 238 — Le budget d'un geste de réaction, débité au-dessus de la garde qui le rend inutile (#22036)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-fi18hh` ·
**Issue** : #22036 · **Instruit par** : #21945 (cycle 237)

## Comment ce cycle a choisi son lot

Pour la deuxième fois de suite, la routine n'a pas eu à chercher : le cycle 237
a clos son journal sur six suivis nommés avec leur raison de non-livraison, et
**#22036 était le seul instruit, borné, et de son propre fait** — c'est la
question généralisée de #21945, posée par le cycle qui l'a livrée.

Le terrain a été mesuré avant d'écrire une ligne. Deux PR ouvertes seulement
(web communautés, Android jeu), et ni l'une ni l'autre ne touche les quatre
handlers de réaction, le limiteur ou le module de budget :

```
git diff --name-only origin/dev...FETCH_HEAD | grep -iE 'ReactionHandler|socket-rate-limiter|message-send-budget|reaction'
→ rien, sur les deux
```

Le corollaire d'asymétrie (#5243) n'avait donc rien à trancher.

### Un rouge hérité a disparu, et c'est la première chose mesurée

`dev-verte.mjs` ouvrait sur un ROUGE nommant `Qualité TS`, et le cycle 237 avait
ouvert **#22044** pour cela — l'ombre de prototype de
`notification-toast-motion.test.tsx`, « sans propriétaire », qui BLOQUAIT sa
fusion. Mesuré sur la tête de `dev` : le fichier emploie désormais
`stubPrototype`, et le gate rend `exit 0` (« Aucune mutation de prototype non
rendue »). La cause est partie par une fusion, pendant les deux heures où le
verdict de `dev` ne disait rien des 224 commits suivants.

> **Un verdict de CI ne dit rien des commits postérieurs à son sha** — la phrase
> que `dev-verte.mjs` existe pour imprimer. Appliquée à un rouge HÉRITÉ, elle
> dit que la première mesure d'un cycle n'est pas « est-ce encore rouge ? » mais
> **« la cause est-elle encore là ? »**, et elle se répond en rejouant le gate,
> pas en relisant l'issue.

## Le défaut

Les quatre handlers débitaient leur seau (30/min chacun) au-dessus de leur garde
d'idempotence — huit branches, quatre handlers, le même geste :

| handler | seau | branches no-op |
|---|---|---|
| `ReactionHandler` | `REACTION_ADD` / `REACTION_REMOVE` | `addResult.unchanged`, « already absent » |
| `AttachmentReactionHandler` | les mêmes configs, clé `userIdOrToken` | `!changed`, `!removed` |
| `PostReactionHandler` | `POST_REACTION_RATE_LIMIT` | `reaction.unchanged`, `!removed` |
| `CommentReactionHandler` | `COMMENT_REACTION_RATE_LIMIT` | `reaction.unchanged`, `!removed` |

Ce qui rend le constat solide plutôt que théorique, et c'est l'issue qui l'avait
vu : **le dépôt NOMME la population concernée sur le site même de chaque
garde** — « optimistic-UI double-fire, *a socket retry after a lost ACK*, or a
second device echoing the same tap » — et l'outbox iOS porte une sorte
`.sendReaction` avec sa politique de réessai aux côtés de `.sendMessage`.

> La garde d'idempotence a été écrite EN CONNAISSANCE du rejeu ; c'est le
> budget, dix lignes plus haut, qui l'ignore.

**Sévérité plus basse que #21945, et il faut le dire** : 30/min contre 10/10 s
pour le seau de conversation, donc la saturation par rejeux est bien plus dure à
atteindre. **Piège armé et imprécision de budget, pas panne mesurée.**

## Ce que le lot OUVRE, et pourquoi la question n'a pas la même réponse partout

Le cycle 237 a laissé une règle : *un lot de budget qui annonce ce qu'il rend
sans annoncer ce qu'il ouvre ne se relit pas.* Ici : **30 → 120** par compte et
par minute (30 gestes écrivants + 90 no-op dispensés), borné, par compte, sous
le limiteur global de 300 req/min par IP. Même forme que le 20 → 80 de #21945.

Mais la question de #21945 — *que devient GRATUIT quand je le rends ?* — a rendu
une réponse que l'issue ne prévoyait pas, et qui a décidé de la rédaction :
**ce que le rendu dispense n'est pas uniforme.** Sur la publication et le
commentaire, la garde no-op est **sous** l'agrégation (`createUpdateEvent`),
donc un no-op dispensé a déjà payé une lecture d'agrégat ; sur le message, la
garde est au-dessus.

L'instinct était de faire remonter la garde au-dessus de l'agrégation — un gain
de performance en prime. **Mesuré : impossible, et pour une raison écrite sur
place.** L'agrégation compose le `data` de l'accusé, qu'un accusé nu fait
rejeter au décodeur iOS (`malformedResponse`). Ce n'est donc pas une lecture
gâchée qu'on dispenserait, c'est une lecture dont le client REÇOIT le résultat
et qu'il lui faut — ce qui **affaiblit** l'argument d'amplification au lieu de
le renforcer.

> **« Cette lecture est-elle du gâchis ? » et « cette lecture est-elle au bon
> endroit ? » sont deux questions, et la seconde se répond chez le CLIENT.** Une
> garde qu'on remonte pour économiser une lecture peut amputer la charge que la
> lecture servait, et le symptôme est un décodage qui échoue chez un seul des
> trois clients.

## La forme : un site unique, et une allocation par SENS

`socketio/utils/reaction-budget.ts`. `rendre()` n'est appelé que par une branche
qui SAIT que la base n'a pas bougé ; un geste REFUSÉ rend un budget dont
`rendre` est un **no-op**, si bien que la structure interdit le rendu d'un refus
au lieu de le déconseiller. Quatre allocations, une par seau et par sens :
saturer les rejeux d'ajout ne doit pas fermer le rendu d'un retrait, qui est
l'autre moitié du double-tap.

`ReactionHandler` perd en prime sa seconde lecture : il composait son refus par
`getRateLimitInfo` appelé APRÈS le débit, et `spend` rend déjà le reste de
fenêtre. Une seconde lecture ne peut pas DIRE si elle regarde la même fenêtre.

## Les trois gestes voisins, instruits parce que l'issue l'exigeait

Le critère de fin demandait la réponse ÉCRITE même quand elle est « rien » — et
la réponse est « rien à rendre » pour les trois, **chacune pour une raison
différente**, ce qui est l'intérêt de l'avoir posée :

| geste | ce que fait un rejeu | verdict |
|---|---|---|
| `MESSAGE_DELETE` | la relecture porte `deletedAt: null` : une seconde suppression ne trouve rien et répond « Message not found » | **REFUS**, pas un geste déjà satisfait — un refus coûte une unité (#20795) |
| `CONVERSATION_JOIN` | rejoindre un fil déjà rejoint LIT l'appartenance, rejoue les épingles, émet `CONVERSATION_JOINED`, calcule la pastille | le geste FAIT et SERT : le débit paie des lectures qui ont lieu |
| `LOCATION_LIVE_START` | `_openSession` REMPLACE l'entrée (échéance, coordonnées) et rediffuse | une écriture à chaque fois |

Aucun des trois ne porte de branche nommée « idempotent » ou « unchanged ». Et
le premier mérite d'être noté : un second `message:delete` est **refusé** là où
le REST est idempotent, ce que le commentaire de `ReactionHandler` cite comme
modèle (« Mirrors the idempotent REST DELETE »). C'est une question d'ACCUSÉ, pas
de budget, et elle n'est pas de ce lot.

## Les dix harnais, et le double partiel qui avait DÉJÀ la forme prescrite

Ajouter `spend` aux quatre handlers a fait tomber **dix suites** sur
`limiter.spend is not a function` — l'inventaire de #22029, le patron que le
`CLAUDE.md` nomme depuis le cycle 91. Rien de neuf.

**Sauf qu'une des dix appliquait déjà la forme prescrite, et tombait quand
même** :

```ts
...(jest.requireActual('…/socket-rate-limiter') as object),
getSocketRateLimiter: () => ({ checkLimit: async () => true }),   // ← partiel
```

`requireActual` prolonge le MODULE ; il ne dit rien de la forme de l'objet
qu'une surcharge REND. Le double partiel avait descendu d'un cran — du module
vers l'instance — là où la règle ne regardait plus.

> **Une règle qui garde un niveau ne garde pas le niveau d'en dessous.** La
> question n'est pas « ai-je prolongé le module ? » mais **« ai-je prolongé tout
> ce que ma surcharge REMPLACE ? »**. Et la forme prescrite est ce qui rend
> l'angle mort coûteux : une suite qui porte le bon idiome ne se relit pas.

### Et la réparation facile aurait désarmé six témoins de refus

Un `spend` qui autorise toujours fait passer les dix suites. Six d'entre elles
pilotent `checkLimit` par `mockResolvedValueOnce(false)` pour exercer leur
chemin de refus : elles seraient passées au vert **par le chemin nominal**. Le
`CLAUDE.md` nomme exactement cela — « un `mockRejectedValue` sur une méthode que
la route n'appelle plus passe au vert par le chemin nominal en croyant tenir le
chemin d'erreur ». `spend` DÉRIVE donc du pilotage que chaque suite écrit déjà.

La réparation est à la RACINE : `limiterModuleDouble` rend le module entier
depuis le `requireActual` du site, et les dix suites ne nomment plus **aucune**
méthode du limiteur — donc la onzième méthode qu'il gagnera ne leur manquera
pas. *Une règle retapée à chaque suite est une règle qu'une suite finira par ne
pas avoir.*

## Le budget de taille, pris par le mauvais bout

Le cycle 237 s'était fait prendre par `gateway-test-file-size-budget` sur des
témoins NEUFS, et en avait tiré « j'avais appliqué la règle au fichier de
PRODUCTION et pas à ses SUITES ». J'avais lu cette leçon et écrit mes témoins
dans des fichiers neufs pour cette raison.

**Le cliquet est tombé quand même — sur mes réparations de HARNAIS** : trois
suites franchissaient le budget (999 → 1004, 1482 → 1484, 1015 → 1024) par des
lignes de plomberie et de commentaire.

> **La règle « on extrait d'abord, on ajoute ensuite » ne distingue pas un ajout
> de VALEUR d'un ajout de PLOMBERIE.** Prévoir le premier ne protège pas du
> second, et le second arrive dans un lot qui pense ne toucher qu'un harnais.

Et la contrainte a de nouveau rendu l'instrument meilleur : c'est elle qui a
forcé la forme à la racine (`limiterModuleDouble`) plutôt que dix prolongations
à la main. Les dix fabriques sont désormais **plus courtes qu'avant le lot**, et
les trois suites sous leur ligne de départ.

## Preuve

| porte | mesure |
|---|---|
| `reaction-budget.test.ts` (neuf) | **9 témoins** |
| `reaction-replay-budget-22036.test.ts` (neuf) | **6 témoins** — un par handler, plus l'isolation |
| périmètre réaction entier (`--testPathPatterns "[Rr]eaction"`) | **76 / 76 suites, 1 037 / 1 037 témoins** |
| `tsc --noEmit` (passerelle) | **0** |
| `gateway-test-file-size-budget` | vert (6 témoins) |
| `journal-one-file-per-entry-guard` | vert (18 témoins) |
| `tsc-never-loaded-tests-ratchet`, `detached-promise-catch-sweep`, `redis-server-skip-single-site-guard`, `preference-writers-atomic` | verts |

**Neuf mutations, neuf témoins qui tombent — un par propriété, et aucune n'en
fait tomber deux au même endroit**, ce qui atteste que les témoins pinnent des
propriétés distinctes et non une implémentation :

| mutation | ce qui tombe |
|---|---|
| message AJOUT : rendu retiré | « MESSAGE — trente réactions déjà posées » |
| message RETRAIT : rendu retiré | « MESSAGE — trente retraits déjà absents » |
| pièce jointe : rendu retiré | « PIÈCE JOINTE — trente réactions déjà posées » |
| publication : rendu retiré | « PUBLICATION — trente réactions déjà posées » |
| commentaire : rendu retiré | « COMMENTAIRE — trente réactions déjà posées » |
| rendu non borné par l'allocation | « LE RENDU EST BORNÉ PAR L'ALLOCATION » |
| `giveBack` ignore l'identité de fenêtre | « UNE FENÊTRE QUI A ROULÉ NE REÇOIT PAS LE JETON » |
| un geste refusé rend son jeton | « UN GESTE REFUSÉ NE REND RIEN » |
| rendu non idempotent (`once` retiré) | « un rendu demandé DEUX fois ne rend qu'un jeton » |

La proof a été **rejouée sur l'arbre final**, après la réécriture des dix
harnais : une preuve mesurée sur un arbre superseded n'est pas une preuve.

### Deux défauts de MES PROPRES témoins, et ce qui les a attrapés

- **Un nettoyage INERTE.** Mon `beforeEach` construisait un
  `new SocketRateLimiter()` et remettait ses seaux à zéro — une instance que les
  handlers n'ont jamais vue, la leur venant de la fabrique du mock. L'isolation
  avait l'air d'exister et n'existait pas ; les seaux fuyaient d'un témoin au
  suivant (la pièce jointe partage `REACTION_ADD` avec le message). **Et la
  mutation ne pouvait pas le dire** : un nettoyage inerte rend les témoins
  PLUS rouges sous mutation, pas moins. Il est remplacé par la vraie instance
  (`getSocketRateLimiter()`) **et par un témoin qui PROUVE le départ à vide** —
  sans quoi la moitié du dispositif reste une intention.
- **Un témoin de roulement de fenêtre qui ne roulait pas.** `reset()` suivi d'un
  `spend()` dans la même milliseconde recrée une entrée au MÊME `resetTime`,
  donc à la même identité : le rendu décrémentait, et le témoin tombait pour une
  raison juste que j'avais mal nommée. La fenêtre roule par le TEMPS
  (`jest.setSystemTime`), et c'est une propriété de la fenêtre FIXE du magasin,
  pas du rendu — écrite sur le témoin.

## La question posée aux voisins, et sa réponse — la famille est CLOSE

Le cycle 237 a laissé une règle : *un lot ne se termine pas à son correctif, il
se termine quand la question qui l'a produit a été posée aux voisins.* Elle a
été posée aux **25 sites de débit** de `src/socketio/`, et la réponse est que
**la famille est close** : aucun autre site ne porte de garde d'idempotence sous
son débit.

Les deux candidats qui en avaient l'air, et pourquoi ils n'en sont pas :

| site | ce qu'on espérait | ce qui est mesuré |
|---|---|---|
| `MESSAGE_EDIT` | une édition au MÊME contenu serait un no-op | **aucune** branche `unchanged` : le chemin écrit quoi qu'il arrive. Rien à rendre, parce que rien n'est épargné |
| `LOCATION_LIVE_STOP` | arrêter un partage déjà arrêté | `_closeSession(key)` est **inconditionnel** et aucune branche ne distingue « il n'y avait pas de session » |

Le second mérite la distinction, parce qu'il est le plus proche sans être du
même genre : **arrêter deux fois est idempotent en EFFET, et aucun site ne le
SAIT.** Rendre un jeton y demanderait d'abord de faire RAPPORTER le verdict à
`_closeSession` — donc d'inventer la connaissance, là où ce lot n'a fait que
brancher une connaissance que huit branches déclaraient déjà.

> **« Ce geste est idempotent » et « un site de ce geste SAIT qu'il n'a rien
> fait » sont deux affirmations, et c'est la seconde qui rend un jeton
> rendable.** La famille que #21945 a ouverte est celle des gardes qui
> DÉCLARENT le no-op — elle se compte, et elle est vide après ce lot. Un lot qui
> voudrait du premier genre serait un lot d'instrumentation, pas de budget, et
> il devrait justifier à part la valeur de la connaissance qu'il ajoute.

Les autres sites sont des lectures (`REACTION_SYNC`, `COMMENT_SYNC`,
`POST_ROOM`, `CONVERSATION_VIEWING`), de l'éphémère (`TYPING_INDICATOR`), ou des
écritures franches (E2EE, appels, authentification).

## Le rouge que la suite COMPLÈTE a rendu, et qui n'était pas de la famille documentée

La suite entière, rejouée dans la forme de la CI (`--shard=n/3`, `--maxWorkers=2`,
**3 340 suites, 48 218 témoins**), a rendu **sept** suites rouges : **six** de la
famille documentée du conteneur (`heif-convert`, `avifenc`, `jpegtran` ABSENTS —
discriminant rejoué, et le compte tombe exactement sur les « 6 suites, 17
témoins » que le `CLAUDE.md` racine annonce), et **une** qui n'en était pas :
`claude-md-paths-exist-guard`, sur la dette d'`apps/ios/CLAUDE.md` (5 contre un
plafond de 4).

**Mon diff ne touche aucun fichier d'`apps/ios`** (mesuré : `git diff --name-only
origin/dev...HEAD -- apps/ios` → vide), et le rouge se reproduit sur `dev` nu.
C'est donc un rouge de BASE — mais il vit dans la suite de la PASSERELLE, donc il
rougit le job `Tests · gateway` de toute PR, la mienne comprise. Il fallait le
traiter pour que ce lot ait un verdict.

### Ma première mesure était fausse, et c'est sa PATRON qui l'était

J'ai d'abord écrit un balayage à la main et conclu que les cinq chemins
introuvables étaient `apps/ios/Build/`, `apps/ios/test-results/recette/` et trois
autres. **Faux** : le patron du cliquet exige une EXTENSION de fichier
(`\.(?:tsx|ts|mjs|…|swift|kt|py|sh)`), donc il ne compte aucun répertoire. Mon
regex, plus permissif, mesurait une autre population — et j'allais attribuer le
rouge à un lot de recette qui n'y est pour rien.

> **Un relevé qui reproduit un rouge se fait avec le PATRON de l'instrument, pas
> avec un patron qui lui ressemble.** C'est la leçon 261 appliquée à une
> reproduction : *mon discriminant voit-il la même chose que le sien ?* Et le coût
> du raccourci n'est pas un faux négatif, c'est une FAUSSE ATTRIBUTION — j'avais
> déjà le nom d'un commit à accuser.

### La cause n'était pas une dette de documentation

Remesuré avec le vrai patron, les cinq sont des fichiers Swift — et **quatre
EXISTENT**. Leurs citations sont des chemins relatifs justes : relatifs à
`apps/ios/Meeshy` pour l'app, aux CIBLES du paquet pour les deux du SDK. Ce qui
manquait était une entrée dans `BASES_PAR_DOCUMENT`, faute de quoi le cliquet
essayait sur un document iOS les racines de la PASSERELLE —
`apps/ios/src/routes/Features/Navigation/Router.swift`, une adresse qui n'a jamais
existé.

Le cliquet DOCUMENTE déjà ce correctif pour le paquet Swift voisin (« Un paquet
Swift cite relativement à ses cibles, pas à un `src/` »). L'app iOS ne l'avait
jamais reçu : sa « dette » de 4 n'était pas une dette, c'était la mesure d'un
instrument qui regardait au mauvais endroit — et le cinquième fichier,
correctement cité par les lots du toast d'un proche, l'a fait franchir son
plafond. **Aucun de ces lots n'a tort : ils ont cité juste.**

→ **#22084**, réparée dans ce lot par un commit séparé. Le compte tombe de **5 à
1**, et le résidu unique est une abréviation à points de suspension, qui n'est
pas une adresse.

> **Le cliquet en sort PLUS FORT, pas plus permissif** — 31 des 32 citations du
> document sont désormais vérifiées au lieu de 27. C'est le sens qui compte :
> devant un cliquet qui dépasse son plafond, la réparation n'est pas de monter le
> plafond (« quand le cliquet tombe, la réparation est le `.catch`, jamais une
> ligne d'inventaire »), et ici elle ne l'était pas non plus — c'était de rendre
> la MESURE juste. Trois mutations le prouvent : retirer la racine `Meeshy` rend
> 3, retirer les cibles du SDK rend 3, retirer l'entrée rend 5 — chaque racine
> porte réellement deux fichiers.

**Pourquoi il voyage avec ce lot plutôt que dans sa propre PR** : ma PR ne peut
pas être verte sans lui, aucune branche vivante n'écrit ce terrain (donc
l'asymétrie de #5243 n'a rien à trancher), et le séparer coûterait deux cycles de
CI de plus pour le même résultat. Il est dans son propre commit, avec sa propre
issue, et déclaré dans le corps de la PR — ce qui est la condition pour qu'un lot
en porte un autre.

## Suivis ouverts

- **#22044** — SOLDÉE de fait par une fusion de `dev` (gate rejoué vert sur la
  tête). À fermer avec cette mesure.
- **#22029** — les harnais au double partiel de `socket-rate-limiter`. Ce lot en
  répare **dix** (celles du périmètre réaction) et pose la forme à la racine qui
  les en dispense ; les ~77 autres et le cliquet restent à l'issue.
- **#21946** — le magasin est une `Map` d'INSTANCE : le plafond comme
  l'allocation sont ceux du PROCESSUS. Ce lot ne le corrige ni ne le masque.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`), qui partagent les mêmes
  configs : antérieure au lot, hors de son ressort, et le rendu la RESPECTE.
- **Un second `message:delete` est REFUSÉ** là où le REST est idempotent —
  question d'accusé, pas de budget, non ouverte faute d'avoir mesuré ce qu'un
  client en fait.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (§ ci-dessus) : aucune
  issue ouverte, parce que ce serait un lot d'INSTRUMENTATION dont la valeur se
  justifie à part, et que son seau (30/min) ne montre aucune tension.
- **#22060**, **#21944 (moitié cliente)**, **#21993**, **#21661**, **#21721**,
  **#21625 point 2**, **#21683** — hérités des cycles 232-237, intacts.
