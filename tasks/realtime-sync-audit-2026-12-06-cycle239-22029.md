# Cycle 239 — Quatre-vingt-dix fabriques doublaient le limiteur ; quatre-vingt-dix-huit pour cent de ses budgets y arrivaient `undefined` (#22029)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-pporl1` ·
**Issue** : #22029 · **Instruit par** : #21945 (cycle 237) et #22036 (cycle 238)

## Comment ce cycle a choisi son lot

Troisième fois de suite que la routine n'a pas eu à chercher. Le cycle 238 a
clos son journal sur sept suivis nommés ; deux étaient instruits et bornés —
**#22029** (les harnais au double partiel) et **#21946** (le magasin du limiteur
est une `Map` d'instance, donc le plafond est celui du PROCESSUS).

**#21946 est le défaut le plus grave des deux, et c'est #22029 qui a été pris.**
La raison n'est pas la taille : c'est que #21946 rend `checkLimit` ASYNCHRONE sur
une douzaine de handlers, et que la preuve d'un tel portage passe par les
harnais — ceux-là même dont ce lot mesure qu'ils ne modélisent pas le module.

> **Un lot dont la preuve dépend d'un instrument cassé répare l'instrument
> d'abord.** Porter la fenêtre dans Redis sous 90 fabriques qui réénumèrent la
> surface du limiteur aurait rendu un VERT dont la valeur est inconnue — et le
> cycle 238 a mesuré exactement cette forme : un `spend` complaisant faisait
> passer six témoins de REFUS par le chemin nominal.

### Le terrain, et un rouge hérité qui n'était plus là

Quatre PR ouvertes, aucune ne touche le terrain (mesuré fichier par fichier) :
le corollaire d'asymétrie (#5243) n'avait rien à trancher.

`dev-verte.mjs` ouvrait sur un **ROUGE à sept jobs**, verdict vieux de 190
minutes, et **50 commits depuis**. La première mesure n'est pas « est-ce encore
rouge ? » mais « la cause est-elle encore là ? » — les trois causes distinctes
ont été rejouées sur la tête, et **les trois avaient été réparées par des
fusions** :

| job rouge | cause au verdict | sur la tête |
|---|---|---|
| `Tests · voie de parité` | `claude-md-paths-exist-guard`, dette iOS 5 > 4 | **VERT** — c'est #22084, livré par le cycle 238 ; la dette déclarée est tombée à 1 |
| `Gardes du dépôt` | « AMÉLIORATION NON ENREGISTRÉE : 267 entrées de catalogue TS, référence 268 » | **VERT** — référence abaissée à 267 |
| `Tests · web` | deux témoins d'avatar d'en-tête de fil (#10300) | **VERT** — 45/45 |

> Le cycle 238 avait tiré cette règle d'un seul rouge hérité. Elle s'est
> vérifiée **trois fois dans le même relevé**, et le troisième cas mérite d'être
> noté : la cadence de fusion de ce dépôt est telle qu'un verdict de 190 minutes
> peut décrire un arbre qui n'existe plus. **Un verdict porte sur un SHA, pas
> sur une branche** — c'est la phrase que `dev-verte.mjs` imprime, et elle vaut
> autant pour un rouge que pour un vert.

## Le défaut

`utils/socket-rate-limiter.ts` expose deux choses de nature différente : une
TABLE de 48 budgets et une CLASSE à sept méthodes publiques. **Quatre-vingt-dix
fabriques de `jest.mock` en réénumèrent l'une, l'autre, ou les deux à la main**,
et le compte des budgets dit la taille du trou :

```
218 entrées de budget écrites à la main, dans 78 fichiers        (≈ 3 par harnais)
 48 budgets réels
```

**Un harnais modélisait donc trois budgets sur quarante-huit** : les
quarante-cinq autres y arrivaient `undefined`. L'issue nomme les deux issues
possibles, et c'est la seconde qui la motive : un budget `undefined` dont un
chemin ne lit que le `keyPrefix` produit la clé `'socket:undefined'`, et **la
garde se tait**. Le symptôme est un VERT sur une règle qui ne s'applique plus.

Le plus net des sites mesurés — les sept harnais de `LocationHandler` :

```ts
SOCKET_RATE_LIMITS: { LOCATION_LIVE_START: {}, LOCATION_LIVE_UPDATE: {}, LOCATION_LIVE_STOP: {} },
getSocketRateLimiter: () => ({ checkLimit: async () => true }),
```

Des budgets CREUX — ni `maxRequests`, ni `windowMs`, ni `keyPrefix` — sous un
verdict qui autorise toujours. La garde de débit de la localisation en direct
n'était pas mal testée : elle n'était pas testable.

### Deux niveaux de perte, et un seul discriminant ne les voit pas

| niveau | ce que le harnais réénumère | ce qu'un ajout au module y devient |
|---|---|---|
| MODULE | la table des budgets | un budget NEUF est `undefined` |
| INSTANCE | la surface de la classe | une MÉTHODE neuve est `undefined` |

#21945 a buté sur le premier, #22036 sur le second — dans une suite qui portait
**déjà** la forme prescrite (`requireActual` + surcharge ciblée) et qui est
tombée comme les autres. Mesuré sur la tête de `dev` avant ce lot : **67
fabriques** sans aucun `requireActual`, **11** avec `requireActual` et une
instance écrite à la main, **10** à la forme de la racine.

## Ce que le lot fait, et dans quel ordre

1. **Le cliquet, à inventaire VIDE** (`socket-limiter-partial-double-ratchet`),
   et son balayage. C'est la moitié qui compte : réparer les 90 répare
   l'INSTANT, et le dépôt a déjà écrit cette règle **trois fois** sans qu'elle se
   propage (cycles 91, 93, 104).
2. **La forme à la racine est complétée** : `getTrackedCount` lui manquait (voir
   plus bas), et un point d'extension `module:` lui a été ajouté — 49 harnais
   surchargent `checkSocketRateLimit`, qui est un export du MODULE et non un
   membre de l'instance.
3. **Les 78 fabriques converties**, 75 par transformation mécanique, 3 à la main.

### Pourquoi un inventaire VIDE, là où l'aîné de cette famille porte une dette

`response-schema-stub-ratchet` borne une dette et force sa décrue, et sa raison
est mesurée : 84 de ses 87 suites restaient VERTES quand on retirait leur
bouchon. Ici l'arbitrage est l'inverse — la forme conforme existe, elle tient en
six lignes, et la conversion ne demande **aucune décision par site**. Porter une
dette aurait gardé 78 sites dont chacun se périme au prochain budget ajouté.

## `getTrackedCount` — la « forme complète » de #22036 en portait six sur sept

Le cliquet DÉRIVE la surface attendue de la source de la classe plutôt que de la
fixer. C'est cette dérivation, écrite pour que la huitième méthode ne manque pas
en silence, qui a mesuré que la **septième manquait déjà** : le port complet de
#22036 pose `checkLimit`, `getRateLimitInfo`, `reset`, `destroy`, `spend` et
`giveBack`. Pas `getTrackedCount`.

Sans appelant de production (vérifié : seules les deux suites du limiteur
l'appellent, sur la vraie classe) — donc **piège armé, pas panne**, et il faut
le dire ainsi. Mais c'est exactement la forme du défaut que le lot ferme, dans
le helper écrit pour le fermer.

> **Un port « complet » est complet à la DATE où on l'écrit.** La seule
> complétude qui ne se périme pas est celle qui se DÉRIVE de ce qu'elle double —
> et l'écrire a suffi à trouver ce qu'une relecture n'avait pas vu.

## Le piège de la conversion : un port complet SILENCE un espion

76 des 77 suites sont passées du premier coup. La seule rouge est
`MessageHandler.replayBudget-21945` — la suite qui prouve le rendu de jeton du
cycle 237 — et sa cause est la plus intéressante du lot : elle **espionnait**
`giveBack` (`giveBack: (...a) => mockGiveBack(...a)`), et le port complet, en le
fournissant, a écrasé l'espion. Témoin inerte, zéro appel observé.

> **Un double complet n'est pas neutre : il REMPLACE ce que la suite observait.**
> La question à poser à toute généralisation de harnais n'est pas « la surface
> est-elle complète ? » mais **« qu'est-ce que cette suite OBSERVAIT, que ma
> complétude vient de fournir à sa place ? »** — et le symptôme n'est pas un
> rouge, c'est un vert, dès que la suite n'assert pas sur le compte d'appels.

Le point d'extension `instance:` existe pour cela. Et la seconde moitié de cette
suite a exigé mieux : elle pin « la FENÊTRE chargée voyage avec le rendu », donc
l'identité de fenêtre que `spend` rend doit être OBSERVABLE. La lui imposer
depuis la constante arbitraire du double rendait le témoin inerte — `spend`
dérive désormais son `window` du `resetTime` que la suite pilote, et retombe sur
la constante quand elle n'en pilote pas. C'est la philosophie que le helper
énonçait déjà pour le verdict (« le verdict se DÉRIVE au lieu de se fixer »),
appliquée au champ voisin.

## Le cliquet s'est trompé DEUX FOIS, et ce sont ses propres mutations qui l'ont dit

Le premier jet n'admettait qu'une seule forme : « la fabrique appelle
`limiterModuleDouble` ». Deux erreurs, de sens opposé.

**1. Trop étroit — il condamnait la forme la plus FIDÈLE du dépôt.**
`reaction-replay-budget-22036.test.ts` monte le VRAI limiteur
(`new actual.SocketRateLimiter()`, partagé par les quatre handlers) pour prouver
le comportement de budget réel. Il ne réénumère rien ; la règle lui ordonnait de
passer à un faux.

> **Un cliquet qui prescrit une FORME au lieu d'interdire un DÉFAUT finit par
> interdire mieux que ce qu'il prescrit.** Le discriminant nomme donc les deux
> objets écrits à la main, et laisse passer tout ce qui dérive du module réel.

**2. Contournable par sa propre échappatoire — et c'est une mutation qui l'a
montré.** La mutation « un harnais réénumère sa table » devait rendre le cliquet
rouge. **Elle ne l'a pas fait** : le discriminant testait
`limiterModuleDouble` d'ABORD et rendait `conforme` avant de regarder la table,
si bien qu'une réénumération passée par le point d'extension `module:` restait
invisible.

> **Un cliquet qui reconnaît une forme CONFORME avant de chercher le DÉFAUT se
> laisse contourner par l'échappatoire qu'il vient d'ouvrir.** L'ordre des
> tests d'un discriminant est une propriété, pas un détail de rédaction — et
> elle se garde par un témoin (celui-ci en a un).

Et la correction de l'ordre a produit un troisième faux pas, dans l'autre sens :
le volet « instance » cherchait `checkLimit:` et accusait les quatre suites de
#22036, qui exposent légitimement un `checkLimit` ESPIONNÉ par `instance:`.
Surcharger UN membre d'une instance dérivée n'est pas la réénumérer. Le
discriminant nomme désormais les deux FABRIQUES (`getSocketRateLimiter`,
`SocketRateLimiter`), que la forme conforme ne nomme jamais.

**Sa limite est ÉCRITE**, parce qu'un cliquet dont la limite ne l'est pas se lit
comme complet : il juge la FABRIQUE, pas le fichier. Une instance écrite dans la
portée du dessus échappe au second volet, ce qui n'est pas décidable
statiquement. Les deux sites qui avaient cette forme sont convertis par ce lot.

## Preuve

| porte | mesure |
|---|---|
| `socket-limiter-partial-double-ratchet` (neuf) | **10 témoins**, inventaire VIDE |
| les 77 suites touchées | **77 / 77 suites, 1 315 / 1 315 témoins** |
| `tsc --noEmit` (passerelle) | **0** |
| `require-actual-bun-parity` | vert — les 78 sites neufs sont préchargés par auto-découverte |
| `gateway-test-file-size-budget` | vert (6 témoins) |
| suite ENTIÈRE de la passerelle | voir § ci-dessous |

**Cinq mutations, et la quatrième n'a pas fait ce qu'on lui demandait** — c'est
elle qui a trouvé le défaut d'ordre ci-dessus :

| mutation | ce qui tombe |
|---|---|
| le balayage ne rend plus rien | les DEUX témoins de non-vacuité |
| patron `socket-rate-limiter'` (avec quote de fin — le défaut de relevé de #21945) | « il voit les DEUX orthographes » |
| `getTrackedCount` retiré du port | « le double rend TOUTES les méthodes publiques » |
| `...(input.module ?? {})` retiré | « `module` surcharge un export du module » |
| réénumération par `module: { SOCKET_RATE_LIMITS: … }` | **RIEN — le défaut d'ordre**, corrigé, puis gelé par un témoin |

### La valeur, MESURÉE et non déduite

Un harnais jetable, monté exactement comme les convertis, interrogé sur ce que
la suite VOIT :

```
budgets visibles : 48
LOCATION_LIVE_START : {"maxRequests":10,"windowMs":60000,"keyPrefix":"socket:location:live-start"}
```

Avant le lot, les sept harnais de `LocationHandler` voyaient trois clés dont la
valeur était `{}`. Le reste du tableau de bord d'un budget — plafond, fenêtre,
préfixe de clé — n'existait pas pour eux.

### Le cliquet neuf a fait rougir un cliquet VOISIN, par son propre FIXTUR

Le témoin « monter le VRAI limiteur est conforme » portait un fixtur en
template-literal contenant le texte `jest.requireActual('x')`. Ce n'est pas un
appel : c'est une chaîne. Mais **le balayage de #6519 lit le TEXTE des suites**
— il existe pour précharger, sous bun, le module réel derrière chaque site — et
il a préchargé `'x'`, qui n'existe pas. `require-actual-bun-parity` ROUGE.

Le dépôt connaissait ce piège : le balayage de #6519 écarte explicitement un
`${…}` dans un spécificateur, « c'est un témoin qui grep sa PROPRE source pour
un motif textuel, jamais un site à précharger ». La carve-out existait ; j'ai
écrit le cas qu'elle ne couvre pas.

> **Le fixtur d'une garde est du SOURCE que les autres balayages lisent.** Un
> cliquet qui écrit du faux code pour s'éprouver publie ce faux code dans le
> périmètre de tous les instruments qui balaient des fichiers de test. La
> question à poser à tout fixtur textuel est **« quel autre balayage lit ce
> fichier ? »**, et la réponse, dans ce dépôt, est « plusieurs ».

Le discriminant n'avait pas besoin de ce texte : il ne lit que l'instanciation
de la classe, la table et les deux fabriques. Le fixtur est donc appauvri, pas
échappé.

**Et le coût réel n'est pas le rouge : c'est que j'avais cité ce gate VERT.**
Il l'était — mesuré avant que les quatre témoins fins ne soient ajoutés. Le
corps de la PR portait « `require-actual-bun-parity` vert » sur un arbre que la
suite du lot a remplacé, et la CI dispatchée sur ce SHA ne pouvait que le
contredire.

> C'est, mot pour mot, ce que le `CLAUDE.md` racine dit du sens le plus coûteux :
> **« un rouge pose une question, un vert n'en pose aucune »**, et un chiffre
> mesuré sur un arbre périmé part dans un corps de PR sans que rien ne demande à
> être vérifié. La règle qui l'attrape n'est pas « rejouer les gates » mais
> **rejouer les gates APRÈS la dernière écriture, et avant de les citer** — ce
> qui vaut autant des gates voisins que des siens.

### Le budget de taille, troisième cycle de suite, et toujours sur de la PLOMBERIE

Le cycle 237 s'est fait prendre sur des témoins neufs, le 238 sur des
réparations de harnais, celui-ci sur **le commentaire de sa propre
transformation** : deux fichiers déjà hors budget ont grandi de 2 et 3 lignes
parce que le bloc généré portait une justification de deux lignes, répétée 75
fois.

La réparation n'est pas d'élargir quoi que ce soit : la justification vit dans
le doc-comment du helper, qui est le seul endroit où elle a un lecteur, et la
recopier 75 fois était de toute façon le défaut que ce dépôt reproche aux
règles retapées à chaque site. **Les 75 blocs sont plus courts que ce qu'ils
remplacent.**

## La question posée aux voisins (point 3 du critère de fin)

Les modules de CONSTANTES PURES doublés sans `requireActual`, mesurés sur la
tête :

| module | fabriques SANS `requireActual` | sa famille |
|---|---|---|
| `socket-rate-limiter` | **0** (88 avec) | ce lot |
| `api-schemas` | **62** | cycle 93 — `response-schema-stub-ratchet` ne garde que les schémas de RÉPONSE |
| `socketio-events` | **30** | cycle 104 (`SERVER_EVENTS`, `ROOMS`) — où la bonne réponse n'est même pas `requireActual`, c'est **pas de double du tout** |
| `message-limits` | **16** | aucune |
| `video-call` (`CALL_EVENTS`) | **10** | aucune |

Relevé, pas correctif — c'est ce que l'issue demandait. **→ #22130.**

Et il faut dire ce que ce relevé ne couvre PAS : il ne compte que les modules
dont la liste de départ portait le nom. Les ~1 000 doubles de `logger-enhanced`
et les 233 de `CacheStore` sont des COLLABORATEURS, dont le doublage est
légitime ; les classer demanderait de juger, module par module, ce que la
production lit de chacun. **Une énumération porte deux affirmations**, et seule
la première est vérifiée ici.

### La preuve sur l'arbre FUSIONNÉ, parce qu'un cliquet garde un arbre qu'il n'a pas vu

Le cycle 231 a écrit la règle en se faisant prendre : *un lot ordinaire livre du
code qui coexiste ; un cliquet livre une INTERDICTION, dont la surface n'est pas
son diff mais le dépôt entier* — et vingt minutes après sa fusion, `dev` était
rouge sur son propre cliquet, par trois fichiers écrits EN PARALLÈLE.

Ce lot livre un cliquet, et `dev` avait avancé de **24 commits (64 fichiers)**
depuis sa base. La question n'était donc pas « ma branche est-elle verte ? » mais
**« l'inventaire est-il encore vide une fois `dev` dedans ? »**.

Mesuré : aucun des 64 fichiers n'est un test de la passerelle qui double le
limiteur — le danger ne se matérialise pas cette fois-ci. Mais la vérification
devait être faite, et elle a été faite sur l'arbre fusionné, artefacts
régénérés (`prisma generate`, `shared` reconstruit) :

| porte, sur `dev` 0f8563fb4 fusionnée | mesure |
|---|---|
| le cliquet + `require-actual-bun-parity` + budget de taille + journal + `claude-md` | **5 / 5 suites, 47 témoins** |
| `tsc --noEmit` (passerelle) | **0** |
| tout le périmètre socket (`src/socketio`, `unit/socketio`, `unit/handlers`) | **381 / 381 suites, 4 990 / 4 990 témoins** |

**Et le premier relevé que j'ai fait de « ce que `dev` a changé » était FAUX** :
`git diff --name-only HEAD..origin/dev` m'a rendu mes 78 conversions, vues en
sens inverse, et j'ai failli conclure que `dev` venait d'ajouter soixante-dix
doubles du limiteur. La question « qu'a changé l'AUTRE branche ? » ne se pose pas
à `HEAD..origin/dev` mais à **`$(git merge-base …)..origin/dev`** — une plage à
deux points entre deux têtes divergentes mélange les deux apports, et elle le
fait dans le sens qui accuse l'autre.

## Prouver par `workflow_dispatch` ne lance pas la même chose qu'une poussée

La CI des PR est gelée dans ce dépôt (`vars.PR_CI_GEL`, lu par le `if:` de chaque
job) : le run de `pull_request` rend `skipped` de bout en bout, et la preuve se
prend par `workflow_dispatch`. C'est la convention, et elle a deux conséquences
que ce cycle a mesurées — aucune n'est écrite ailleurs.

**1. Le dispatch lance PLUS qu'une poussée.** `Cadres de gloire · empiètement` a
pris **11 minutes** sur la base (événement `push`) et **plus de 40** sur le
dispatch. Ce n'est pas un blocage : une étape du job est conditionnée à
l'événement, et elle ne tourne QUE là —

```yaml
- name: Cibles de fidélité — le jeu complet (workflow_dispatch)
  if: github.event_name == 'workflow_dispatch'
  timeout-minutes: 40
```

J'ai d'abord lu ce job comme « probablement bloqué » sur la seule foi d'un écart
de durée × 3,5 avec la base. **Un écart de durée entre deux événements n'est pas
un symptôme tant qu'on n'a pas comparé les ÉTAPES**, et la réponse était dans le
`if:` de la seule étape en cours.

**2. Le dispatch rend des rouges que la PR n'aurait pas eus.** Les trois rouges
de ce lot vivent dans `apps/web` et `services/translator`, que son diff ne touche
pas — l'étape de `Tests · web` est filtrée par zone
(`needs.changes.outputs[matrix.package.zone]`), et elle a tourné quand même.

> **La preuve par dispatch est donc plus STRICTE que ce que la PR aurait subi, et
> c'est à la fois son intérêt et son coût** : elle fait voir l'état réel de la
> base, et elle attache à un lot des rouges qui ne lui appartiennent pas. D'où
> l'obligation de comparer job à job avec la base AVANT de conclure quoi que ce
> soit — et de vérifier, pour chaque étape en échec, qu'elle n'est pas elle-même
> conditionnée à l'événement, sans quoi la comparaison n'en est pas une.

Vérifié pour les trois : `Gate des mots visibles (épure)`
(`if: !cancelled() && matrix.tranche == 2`), `Run tests with coverage
(80% minimum)` (aucune condition) et `Run tests with coverage (bun)` (filtre de
ZONE, pas d'événement) tournent à l'identique sur une poussée. La comparaison
tient.

## Suivis ouverts

- **#21946** — le magasin est une `Map` d'INSTANCE : le plafond annoncé est
  celui du PROCESSUS, et un redéploiement remet tous les seaux à zéro. Ce lot ne
  le corrige pas ; il rend sa preuve possible, ce qui était sa raison d'être
  dans cet ordre.
- **#22130** (neuf) — les 118 doubles partiels des quatre autres modules de
  constantes pures.
- **La limite du cliquet** : il juge la fabrique, pas le fichier. Écrite sur
  place, sans issue — le jour où une troisième instance écrite une portée
  au-dessus apparaît, c'est la relecture de PR qui l'attrape.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) : antérieure, intacte.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (cycle 238) : inchangé.
  Ce lot rend toutefois ses sept harnais capables de l'exercer, ce qu'ils ne
  pouvaient pas avec des budgets creux.
- **#22060**, **#21993**, **#21661**, **#21721**, **#21625 point 2**, **#21683**
  — hérités des cycles 232-238, intacts.
- **#22044** — à fermer : soldée de fait par une fusion, gate rejoué vert.
