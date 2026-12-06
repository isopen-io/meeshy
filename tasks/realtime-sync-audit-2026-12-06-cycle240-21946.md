# Cycle 240 — Le plafond d'un budget socket était celui d'un processus, et trois commentaires annonçaient le Redis qui n'existait pas (#21946)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-hsesii` ·
**Issue** : #21946 · **Instruit par** : #21078 (le budget jumeau), #21945 et
#22029 (cycle 239)

## Comment ce cycle a choisi son lot

Quatrième fois de suite que la routine n'a pas eu à chercher, et la première où
le cycle précédent avait **désigné** le lot nommément. Le cycle 239 a pris #22029
plutôt que #21946 en disant pourquoi : *« un lot dont la preuve dépend d'un
instrument cassé répare l'instrument d'abord »* — porter la fenêtre dans Redis
sous 90 fabriques qui réénuméraient la surface du limiteur aurait rendu un VERT
dont la valeur est inconnue.

L'instrument est réparé depuis hier. Ce cycle prend donc la dette, et le premier
constat de terrain est que l'instrument n'était pas le seul obstacle imaginaire.

### Deux avertissements de l'issue, mesurés : un soldé, l'autre à retourner

L'issue portait un bandeau « ⚠️ ce qui rend ce lot plus gros qu'il n'en a l'air ».
Ses deux clauses ont été vérifiées avant d'écrire une ligne, et **aucune des deux
ne tenait**.

| ce que l'issue annonçait | mesuré sur la tête |
|---|---|
| « `checkLimit` est SYNCHRONE et il est appelé depuis une douzaine de handlers » | **FAUX depuis #21945**, qui l'a rendu `async` (il projette `spend`) ; les douze sites l'attendent déjà |
| « Redis absent ou en panne : FAIL-OPEN » | juste pour le budget jumeau, **à retourner ici** (§ suivant) |

Et la surface réelle à toucher, mesurée plutôt que supposée : `getRateLimitInfo`
avait **2** appelants de production, `reset` et `getTrackedCount` **zéro**.

> **Un avertissement de périmètre est une AFFIRMATION, et il se périme comme un
> compte ou un tri.** Celui-ci datait du cycle 236 ; deux lots l'ont invalidé
> entre-temps, et il aurait suffi à faire reporter le lot une fois de plus — il
> l'avait déjà fait une fois, légitimement. La question à poser à un « c'est plus
> gros qu'il n'en a l'air » n'est pas « combien de temps ça prend ? » mais
> **« cette phrase est-elle encore vraie ? »**.

### Le terrain

Six PR ouvertes, **aucune** ne touche `services/gateway/src/{utils,socketio,handlers}`
(mesuré fichier par fichier) : le corollaire d'asymétrie (#5243) n'avait rien à
trancher.

`dev-verte.mjs` ouvrait sur un ROUGE à quatre jobs, verdict vieux de 108 minutes,
15 commits depuis. Épuisé job par job (règle du cycle 238) :

| job rouge | ce que c'était |
|---|---|
| `Tests · gateway · couverture fusionnée` | un ARTEFACT — la tranche 2/3 a été **annulée**, et le job le dit : « 2 tranche(s) de couverture sur 3 attendues — une tranche perdue ne juge rien ». Les tranches 1/3 et 3/3 sont vertes. Aucune régression de couverture. |
| `Verdict CI` | la projection du précédent |
| `Tests · web` | **vivant** : un témoin d'avatar d'en-tête de fil (#10300), que le cycle 239 avait déclaré « VERT, 45/45 » après l'avoir rejoué localement. Aucun des 15 commits ne touche ce fichier. Confié à un diagnostic séparé — c'est la forme exacte du piège « un VERT local que la CI contredit » du `CLAUDE.md` racine, et il mérite d'être tranché plutôt que recopié. |
| `Web · gardes navigateur · tranche 2` | hors du terrain de ce lot |

> **Une ANNULATION n'est pas un verdict** (#21661), et le cycle 232 l'avait écrit
> des runs ÉVINCÉS. Celui-ci en rend la forme interne : une TRANCHE annulée fait
> rougir le job d'AGRÉGATION, qui est honnête — il refuse de juger sur deux tiers
> — mais son rouge se lit comme une régression de couverture. Le discriminant est
> la conclusion des tranches, jamais celle du job qui les fusionne.

## Le défaut

```
services/gateway/src/utils/socket-rate-limiter.ts:344
  private limits: Map<string, RateLimitEntry> = new Map();
```

Un `Map` d'INSTANCE pour les 48 budgets. « 20 envois par minute » valait 20·N
avec N passerelles — et l'adaptateur Redis de Socket.IO est câblé
(`socketio/redis-adapter.ts`), donc la topologie que le défaut suppose est celle
que le dépôt déploie. Un redéploiement remettait tous les seaux à zéro.

**Et le fichier affirmait l'inverse, trois fois, de deux façons :**

```
:5    * CVE-002 Fix: … using in-memory or Redis-backed token bucket    ← FAUX
:262  * Seule la clé Redis reste ici.                                  ← FAUX
:342  * In-memory rate limiter for Socket.IO events                    ← vrai
```

`grep -in redis` sur le fichier ne rendait que les deux commentaires. C'est la
règle du dépôt sur elle-même — *un commentaire qui ÉNONCE une contrainte est une
AFFIRMATION* — avec la variante la plus coûteuse : ici l'affirmation se relit
comme **une garde de grappe déjà posée**, donc comme une raison de ne pas
regarder.

## La décision du lot : Redis muet DÉGRADE, il n'ouvre pas la porte

C'est la seule prescription de l'issue qui a été retournée, et elle vaut d'être
dite avant le reste.

#21078 est FAIL-OPEN : `consume` rend `null`, le geste passe. **Son arbitrage
est juste pour lui et faux ici**, et le discriminant est la nature du seau :

| seau | ce que coûte « laisser passer » |
|---|---|
| notification d'une paire (#21078) | une bannière de trop |
| débit Socket.IO (CVE-002) | un PROCESSUS |

Un fail-open pur échangerait donc « le plafond est celui du processus » contre
**« il n'y a plus aucun plafond »**, au moment précis où la passerelle est déjà
fragile. C'est strictement PIRE que le défaut qu'on corrige, et il n'y a pas de
façon honnête d'appeler cela une correction de sécurité.

Les deux couches comptent donc TOUJOURS, et un geste est refusé dès que l'une est
pleine. La composition se démontre en une ligne : **le compte de grappe majore
toujours le compte local** (il compte ce processus plus les autres), donc quand
Redis répond c'est lui qui décide, et quand il se tait le seau du processus tient
la garde d'avant le lot. Jamais plus faible qu'aujourd'hui, strictement plus fort
quand Redis répond.

Trois conséquences, toutes mesurées :

- **La dégradation n'ouvre aucune fenêtre de grâce.** La couche locale compte à
  chaque geste, Redis répondant ou non, donc son compteur est déjà chaud à
  l'instant de la panne. Une version qui n'aurait compté localement QUE pendant
  la panne aurait offert un budget neuf à chaque clignement.
- **`RATE_LIMIT_DISABLED=true` ne crée AUCUNE surface** — l'issue l'annonçait
  comme un coût du portage. Le drapeau fait taire `RateLimiter.consume`, donc il
  ne retire que le plafond de grappe ; le limiteur socket y est immune
  aujourd'hui et le reste.
- **Le port est INTÉGRAL, et c'est le plus sûr des deux périmètres.** L'issue
  autorisait de ne porter que les deux budgets d'envoi. Avec la dégradation
  ci-dessus, aucune régression de comportement n'est possible — seulement un
  plafond de grappe ajouté — alors qu'un port partiel exigerait un prédicat
  « ce budget est-il de grappe ? » sans frontière principielle, et un en-tête
  qui dirait « certains budgets sont de grappe, d'autres non ». Accessoirement
  `SOCKET_AUTH` (10/min, « prevents credential stuffing via WS ») est une garde
  d'AUTHENTIFICATION, et 10·N tentatives par minute n'est pas moins grave que
  20·N envois.

## La fenêtre s'aligne sur l'époque, et ce n'est PAS la relaxation de #21078

Deux processus ne peuvent pas s'accorder sur une fenêtre qui démarre au PREMIER
geste : chacun en ouvrirait une à la sienne, soit N clés Redis pour une seule
fenêtre logique. Le début de fenêtre ne peut donc dépendre que de l'horloge —
`floor(now / windowMs) · windowMs`.

#21078 avait dû assumer une relaxation réelle (fenêtre GLISSANTE → FIXE, donc
2·plafond sur un intervalle court). **Ici la fenêtre était déjà fixe** : seule
son ORIGINE change. La propriété de bordure existait dans les deux régimes, et
pour l'abuseur l'écart est NUL — une fenêtre qui démarre à son propre premier
geste lui est parfaitement connue. L'alignement ne la rend prévisible que pour
les autres.

> **Avant d'inscrire « relaxation assumée » au journal, vérifier de quel RÉGIME
> on part.** Recopier la clause de #21078 aurait annoncé une concession que ce
> lot ne fait pas — et une concession annoncée est une concession qu'on
> n'instruit plus.

**Et l'alignement rend GRATUITE l'identité de fenêtre que `giveBack` exige**
(#21945) : la clé PORTE le début de fenêtre, donc une fenêtre qui a roulé n'a
plus de clé à créditer, et `RedisStore.decrement` ne touche jamais une clé
absente. Le verrou que #21945 avait dû écrire à la main (`entry.resetTime !==
spentWindow`) devient une propriété de la clé.

## Le gain qui n'était pas dans l'issue : trois sites faisaient DEUX lectures

`checkSocketRateLimit` et les deux refus de `MessageHandler` composaient leur
délai ainsi :

```ts
const allowed = await rateLimiter.checkLimit(userId, config);
if (!allowed) {
  const info = rateLimiter.getRateLimitInfo(userId, config);   // ← SECONDE lecture
```

C'est exactement le défaut que #21945 a énoncé en créant `RateLimitSpend` : *une
seconde lecture ne peut pas DIRE si elle regarde la même fenêtre*. Sur une
frontière, elle annonce un délai pris dans la fenêtre SUIVANTE — « réessayez dans
60 secondes » pour un seau qui se vide dans 200 ms.

Le plus net est que **le dépôt le savait déjà, et sur ce fichier** :
`ReactionHandler:105` porte le commentaire « `getRateLimitInfo` qui composait ce
refus a disparu : une SECONDE lecture… ». Le motif avait été retiré d'UN site,
par le lot qui en a écrit la règle, et laissé sur les trois autres — dont un qui
le porte pour ses **sept** appelants.

> **Un lot qui retire un motif le retire là où il travaillait.** La question à
> poser au moment où l'on écrit la règle est **« ce motif, qui d'autre
> l'écrit ? »** — une commande, pas une intuition. C'est la forme outillée du
> § « compter les appelants du helper », appliquée non à un helper mais à un
> IDIOME.

Conséquence de structure : **il ne reste AUCUN appelant de production de
`getRateLimitInfo`.** Elle est gardée quand même, et la raison est écrite sur
place : c'est la seule lecture NON consommante de la fenêtre, et la preuve
inter-instances en a besoin — sonder un seau plein par un `checkLimit` consomme
un jeton et falsifie l'arithmétique d'un rendu (c'est le témoin de ce lot qui
l'a appris, voir plus bas).

## Trois pièges payés en chemin

### 1. Mon propre témoin a mesuré une fenêtre qui avait roulé

Le témoin de dégradation est tombé sur son troisième geste : fenêtre de 10 s,
horloge réelle, et le début de fenêtre aligné peut ROULER PENDANT le témoin.

La réparation n'est pas de FIGER l'horloge (ioredis et les minuteries en
dépendent) mais de la **décaler** d'une constante qui place l'instant courant au
milieu de sa fenêtre : le temps continue de couler, avec une demi-fenêtre de
marge garantie. Trois suites portent ce recentrage, et son doc-comment dit que
c'est la propriété assumée du lot vue depuis le banc.

### 2. Mon témoin de rendu comptait faux, et le code avait raison

« Le jeton rendu par une passerelle est rendu POUR LA GRAPPE » échouait. La cause
n'était pas le rendu : c'était ma sonde. **Un geste REFUSÉ consomme son jeton
quand même** — le limiteur incrémente puis refuse, comportement d'avant ce lot —
donc sonder un seau plein par un `checkLimit` le remplit d'un cran de plus et le
rendu suivant ne libère rien. Remplacé par la lecture non consommante.

> Devant un témoin de budget qui échoue, la première question est **« ma sonde
> dépense-t-elle ? »**. Une sonde qui mute est le défaut que #17073 a fermé dans
> la production ; elle se réécrit aussi facilement dans un témoin.

### 3. Une SECONDE suite du limiteur vivait ailleurs, et ma recherche était à portée de RÉPERTOIRE

J'ai cherché les suites du limiteur ainsi :

```bash
ls src/utils/__tests__/ | grep -i 'socket-rate'   # → socket-rate-limiter.test.ts
```

Une seule réponse, et j'ai porté cette suite-là. **`src/__tests__/unit/utils/socket-rate-limiter.test.ts`
existe aussi** — 32 témoins, même nom de fichier, autre arbre — et ses six
témoins de `getRateLimitInfo` sont tombés à la suite ENTIÈRE, pas avant.

> **Une portée est une affirmation, et c'est celle que personne ne relit, parce
> qu'elle ne ressemble pas à un inventaire** (#20091, écrit d'un `path.resolve`
> de cliquet). Elle se rejoue identiquement sur un `ls` : `ls <un répertoire>`
> répond à « quelles suites y a-t-il ICI ? », jamais à « quelles suites testent
> cette unité ? ». La seconde question se pose à `grep -rl` sur le NOM DE
> L'UNITÉ, à la racine des sources.

Et la réparation a appris quelque chose de plus. Cette suite assertait
`info.resetIn === windowMs` pour un utilisateur inconnu — faux sous une fenêtre
alignée sur l'époque, puisque `resetIn` est ce qui RESTE de la fenêtre courante.
La tentation était de relâcher l'attendu en `toBeLessThanOrEqual`. **Épingler
l'horloge à l'époque (`jest.setSystemTime(0)`) rend le début de fenêtre égal à 0
pour TOUTE durée**, si bien que les six attendus d'origine redeviennent EXACTS —
y compris « une entrée non expirée survit au nettoyage », qui dépendait de la
position de l'entrée dans sa fenêtre.

> **Devant un attendu que la nouvelle sémantique rend faux, chercher
> l'instrument qui le rend VRAI avant de le relâcher.** Un attendu relâché ne
> tombe plus — c'est un témoin qu'on vient d'affaiblir au moment précis où il
> aurait le plus de valeur. Les deux suites emploient deux outils différents
> pour la même raison, et c'est cohérent : celle qui a des minuteries factices
> ÉPINGLE l'horloge, celle qui n'en a pas la DÉCALE (§ 1).

### 4. Une TROISIÈME portée choisie à la main, et c'est un témoin qui l'a rattrapée

Après la portée de RÉPERTOIRE (§ 3), j'ai rejoué mes gardes sur une **liste de
48 suites écrite à la main**. Elle contenait `reaction-replay-budget-22036` et
`call-client-reports`, et pas `MessageHandler.replayBudget-21945` — la suite qui
ESPIONNE `giveBack` et assert sur ses arguments. Changer la signature de
`giveBack` (fenêtre → débit entier) l'a fait tomber, et seule la suite ENTIÈRE
l'a dit.

> **Une liste de gardes écrite à la main est une portée, donc une
> affirmation** — la troisième forme de la même faute dans un seul cycle
> (`ls` d'un répertoire, puis une liste de suites). La portée JUSTE se DÉRIVE
> des symboles qu'on a changés :
>
> ```bash
> grep -rlE 'giveBack|clusterCounted|RateLimitSpend|socket-rate-limit-cluster' src --include=*.test.ts
> ```
>
> Seize suites, 306 témoins — dont celle que ma liste avait oubliée.

Et le témoin tombé faisait exactement son travail : il pin « la FENÊTRE chargée
voyage avec le rendu », qui est la propriété que #21945 a créé `RateLimitSpend`
pour tenir. Il a été RENFORCÉ plutôt que relâché — ce qui voyage avec le rendu
doit désormais dire aussi ce que le magasin partagé a fait (`clusterCounted`),
soit les deux moitiés de la même propriété.

### 5. Un `head` dans la commande a masqué 21 rouges, et l'exit code a confirmé le masque

Le premier passage du périmètre socket a rendu « exit code 0, zéro `✕` ». Les
deux étaient vrais **du dernier maillon du tube** : `… | grep … | head -40`
rend le statut de `head`, et les lignes `Tests:` étaient au-delà de la
quarantième. 21 témoins échouaient.

> **Un filtre de sortie est un instrument de mesure, et un tube rend le statut
> de son DERNIER maillon.** Le `CLAUDE.md` racine dit qu'un artefact périmé rend
> un rouge qui ressemble à un défaut du dépôt ; ceci en est le symétrique le plus
> bête — **une commande mal composée rend un VERT qui ne ressemble à rien**, et
> « un vert ne pose aucune question ». La règle de méthode : écrire le verdict
> complet dans un fichier, et le GREP ensuite.

## Le double a dû suivre la SIGNATURE, pas seulement les noms

`getRateLimitInfo` et `reset` devenant `async`, le double de #22029 les rendait
encore synchrones. Le cliquet restait VERT : il DÉRIVE la surface attendue de la
source de la classe, mais il la dérive par NOMS.

> **Un double peut diverger d'un cran plus bas que le niveau où un cliquet le
> garde.** #22029 avait trouvé la perte au MODULE (la table) puis à l'INSTANCE
> (une méthode) ; voici le troisième cran — la SIGNATURE d'une méthode présente.
> La leçon de #22029 (« une règle qui garde un niveau ne garde pas le niveau d'en
> dessous ») s'applique au cliquet qu'elle a produit.

Le double est aligné ; le cliquet n'a pas été étendu à la signature, et c'est
dit : vérifier qu'un double `async` double une méthode `async` demande d'exécuter
le double, ce qu'un balayage statique ne fait pas.

### Et la limite ÉCRITE du cliquet est tombée dans le même lot

Le passage de `checkSocketRateLimit` à `spend` a cassé **une** suite, et c'est
celle-là qu'il fallait pour mesurer l'angle mort que #22029 avait eu la rigueur
d'écrire — *« il juge la FABRIQUE, pas le fichier »* :

```ts
rateLimiter: { checkLimit: async () => true, getRateLimitInfo: () => ({ resetIn: 0 }) },
```

Pas un `jest.mock` : un objet de **dépendances INJECTÉ**. Aucune fabrique à
reconnaître, et pourtant la même perte — deux méthodes sur sept.

> **Un double se reconnaît à ce qu'il DOUBLE, pas au mécanisme par lequel il
> arrive.** `jest.mock` et l'injection de dépendance produisent le même objet
> partiel ; seul le premier a une fabrique qu'un balayage peut nommer.

`limiterInstanceDouble` est extrait de `limiterModuleDouble` pour cet usage, et
le site fautif est converti. **Les onze autres sites de cette forme sont VERTS,
et il faut dire pourquoi** : leur chemin de production appelle `checkLimit` EN
DIRECT au lieu de passer par `checkSocketRateLimit`. Piège armé, pas panne —
le prochain de ces chemins qui adoptera `spend` les fera tomber, et le cliquet
restera vert. Relevé et chiffré : **→ #22161.**

## Preuve

| porte | mesure |
|---|---|
| `socket-rate-limiter-cross-instance-21946.test.ts` (neuf, `redis-server` RÉEL) | **6 / 6** |
| `socket-rate-limiter-degradation-21946.test.ts` (neuf) | **4 / 4** |
| `socket-rate-limit-cluster.test.ts` (neuf) | **7 / 7** |
| `utils/__tests__/socket-rate-limiter.test.ts` (existant, portée async) | **26 / 26** |
| `__tests__/unit/utils/socket-rate-limiter.test.ts` (la seconde, trouvée à la suite entière) | **32 / 32** |
| `tsc --noEmit` (passerelle) | **0** |
| `socket-limiter-partial-double-ratchet` + `detached-promise-catch-sweep` + budgets de taille + `claude-md-paths-exist-guard` | verts |
| suite ENTIÈRE de la passerelle | § ci-dessous |

Les six témoins inter-instances, un par propriété : le partage de fenêtre (le
4e geste est refusé chez la voisine, qui n'a jamais vu les trois premiers),
l'isolation par compte, l'isolation par budget, le rendu qui traverse, la lecture
commune, et **le redémarrage qui ne remet rien à zéro** — la seconde moitié du
défaut, celle qu'un témoin d'instances seul ne voit pas.

### Ce que la couche de grappe COÛTE, mesuré

Chaque événement socket fait désormais un aller-retour Redis. Mesuré sur 2 000
débits, après chauffe, contre un `redis-server` en loopback — qui est la
topologie de production (#9232 : staging et production partagent un serveur
physique) :

| magasin | p50 | p95 | p99 |
|---|---|---|---|
| LOCAL seul (avant le lot) | 0,005 ms | 0,009 ms | 0,035 ms |
| LOCAL + GRAPPE | 0,056 ms | 0,115 ms | 0,641 ms |

**+51 µs au p50, +106 µs au p95**, pour un `pipeline` de deux commandes. À
comparer à ce que fait le handler derrière : une lecture Prisma et une
diffusion. Le budget le plus bavard du dépôt est `LOCATION_LIVE_UPDATE`
(120/min par compte, soit 2 Hz) : 0,1 ms par geste n'y est pas mesurable.

Le banc n'est pas committé, et c'est délibéré : une assertion de DURÉE en CI est
instable, et un témoin qui tombe pour une raison qu'on ne contrôle pas apprend à
ignorer les rouges. La mesure est ici, avec sa méthode
(`checkLimit` en boucle, `process.hrtime.bigint`, quantiles sur l'échantillon
trié) — reproductible, pas gardée.

### Budget de taille : quatrième cycle de suite, et cette fois la règle a tenu

`MessageHandler.ts` est à 2 110 lignes, très au-delà du plafond, et mes deux
correctifs y ajoutaient d'abord **+4** par un commentaire de trois lignes répété
deux fois. Le diff est aujourd'hui **8 ajoutées / 8 retirées** : la justification
vit dans le doc-comment du limiteur et dans la décision, qui sont les seuls
endroits où elle a un lecteur.

C'est la leçon du cycle 239 appliquée avant de se faire prendre, et il faut dire
d'où est venue l'alerte : pas d'une relecture, mais d'un `wc -l` passé sur les
fichiers touchés en même temps que les tailles des fichiers NEUFS. **La question
« ai-je grossi un fichier déjà hors budget ? » se pose à `git diff --numstat`, et
elle se pose à chaque lot, pas aux lots qui semblent gros.**

## L'audit adversarial avait raison SIX fois, et le pire constat n'était dans aucune de mes huit questions

#21946 classe ce lot « contrôle d'accès/protocole » et exige l'agent
`auditeur-adversarial` ; le `CLAUDE.md` racine l'exige pour l'authentification,
et `SOCKET_AUTH` (10/min, « prevents credential stuffing via WS ») en est une.
Je lui ai posé huit angles d'attaque nommés. **Il a écrit cinq témoins, dont
quatre TOMBAIENT contre le code livré** — et le constat le plus coûteux ne
répond à aucune des huit questions.

### 1. La dégradation gardait les ERREURS, pas le TEMPS

C'est le défaut que je n'avais pas vu, et il est de MA décision, pas d'un détail
d'implémentation. Toute l'architecture à deux couches existe pour qu'un Redis
indisponible ne retire pas le plafond. Elle le fait pour un Redis **mort** — qui
rejette tout de suite (`enableOfflineQueue: false`, `maxRetriesPerRequest: 1`)
et dont le `catch` rend `null`. Elle ne le faisait pas pour un Redis **vivant et
non réactif** : fsync d'AOF, réécriture, `KEYS` d'un voisin, swap. La connexion
reste écrivable, la commande part, et **rien ne la rappelle** — aucun
`commandTimeout`, aucune échéance.

Mesuré sous `DEBUG SLEEP 3` : **2 852 ms sur un seul `spend`**. Les chemins
concernés sont les plus chauds du produit : `CALL_ICE_CANDIDATE` (150/5 s — un
flush de gathering fait quinze à vingt-cinq débits SÉRIALISÉS), `CALL_SIGNAL`,
`TYPING_INDICATOR`, `LOCATION_LIVE_UPDATE`.

> **Le lot argumentait sa propre non-fail-open par « au moment précis où la
> passerelle est déjà fragile » — et un Redis LENT est ce moment, auquel il
> venait d'ajouter un couplage synchrone.** L'argument était juste et sa mise en
> œuvre le contredisait : j'avais raisonné sur la DISPONIBILITÉ du magasin, pas
> sur sa LATENCE, alors que ma propre phrase nommait le mauvais moment.

Et le tableau des budgets portait l'avertissement : le commentaire de
`CALL_ICE_CANDIDATE` raconte un incident de production, « call killed 382 ms
after connecting ». Le budget le plus sensible à la latence du dépôt est celui
qui gagnait le plus d'allers-retours, et son commentaire le disait.

Corrigé : les quatre appels de grappe sont bornés à **50 ms**, choisi sur ma
propre mesure (plus de 400× le p95 de 0,115 ms, donc indéclenchable sur un
magasin sain). Deux pièges dans la correction elle-même :

- **`Promise.race` n'annule rien.** La promesse perdante continue et se règle
  plus tard, sans observateur — et un rejet sans écouteur **termine le
  processus** sous Node 22. Le `.catch` est la moitié obligatoire de l'échéance,
  pas une précaution ; c'est la leçon 230 du dépôt, rejouée dans un lot qui n'a
  rien à voir avec elle.
- **Renoncer n'empêche pas Redis de compter.** Le jeton peut être débité après
  l'échéance ; nous le tenons alors pour non compté, ce qui est le sens SÛR
  (le rendu saute la grappe), jamais l'inverse.

### 2. Un débit que la grappe n'avait pas compté se rendait quand même à la grappe

`RateLimitSpend` ne portait aucune trace de ce que la couche partagée avait
fait. `giveBack` ne gardait que l'identité de fenêtre, puis appelait
`releaseClusterWindow` **inconditionnellement**. Scénario mesuré : A débite
pendant un accroc Redis (local 1, grappe 0), B débite ses trois jetons (grappe
pleine), A détecte un rejeu et rend — **grappe = 2**, et une passerelle C
obtient un quatrième geste accepté sous un plafond de 3.

> **C'est la doctrine que le fichier CITE, trois lignes plus haut** — « un débit
> que le magasin n'a pas compté ne se rend jamais » (#20795). Je l'avais recopiée
> en commentaire au-dessus d'un code qui ne pouvait pas la respecter : rien dans
> le verdict ne disait ce que la grappe avait fait. **Citer une doctrine n'est pas
> l'appliquer, et un commentaire juste posé sur un code qui ne peut pas le tenir
> se relit comme une garde.**

Corrigé par `clusterCounted` sur `RateLimitSpend`, et `giveBack` prend le DÉBIT
au lieu de sa seule fenêtre.

### 3. Quatre affirmations fausses, dont la PRÉMISSE du lot

Le lot corrige trois commentaires menteurs et en a introduit quatre. La pire :

> « L'adaptateur Redis de Socket.IO est pourtant câblé, **donc la topologie que
> le défaut suppose est celle que le dépôt déploie.** »

**Faux.** `docker-compose.{prod,staging}.yml` déclarent la passerelle sous un
`container_name` FIXE — ce qui interdit `--scale` — et aucun `replicas`
n'existe dans le dépôt. **N = 1.** Le doc-comment de l'adaptateur dit lui-même
« horizontal scaling is **opt-in** via REDIS_URL ».

> **Un adaptateur câblé prouve que le code SUPPORTE une topologie, pas que le
> dépôt la DÉPLOIE.** Le défaut a donc deux moitiés, et une seule est à l'œuvre
> aujourd'hui : le REDÉPLOIEMENT (réel) et le MULTI-INSTANCE (latent). Le
> portage reste juste ; son récit était gonflé d'un facteur que personne
> n'aurait vérifié.

Et il faut dire où cette phrase a été écrite : **dans le document qui dénonce la
même faute trois paragraphes plus haut**, à propos des trois commentaires qui
annonçaient un Redis inexistant. J'ai relu mon diff contre la règle et j'ai
produit la règle violée dans le même fichier — c'est la forme exacte du constat
du cycle 202 (« écrire une règle ne l'applique pas au lot qui l'écrit »).

Les trois autres : « posé une fois au démarrage (`server.ts`) » alors que
l'unique appelant est `MeeshySocketIOHandler` ; « un rendu vers une fenêtre
expirée ne trouve plus de clé » alors que la durée de vie est posée au PREMIER
débit, donc la clé survit à sa fenêtre (la sûreté vient de la garde d'horloge,
pas de l'expiration) ; et un compte qui se contredisait **dans le même
document** — « 2 appelants de production » puis « les trois appelants ».

### 4. « 48 budgets » étaient 56, dont deux E2EE

`SOCKET_RATE_LIMITS` en porte 48 — et huit autres sont déclarés HORS du tableau
et passés au même limiteur : trois dans `PostReactionHandler`, trois dans
`CommentReactionHandler`, `E2EE_SIGNAL_SOCKET_RATE_LIMIT` et
`E2EE_VERIFICATION_SOCKET_RATE_LIMIT`.

> J'ai compté la TABLE, pas les APPELANTS. C'est la leçon 261 du dépôt — une
> énumération porte deux affirmations, et seule la première est vérifiée — et
> elle coûte plus cher ici qu'ailleurs : **deux des huit budgets omis sont des
> budgets E2EE**, sur un lot qu'on fait justement relire par un auditeur de
> contrôle d'accès. Sous-estimer la surface qu'on soumet à un audit en diminue
> la valeur.

### 5 et 6. Deux pièges armés, soldés

La dépendance aux **horloges synchronisées** n'était écrite nulle part : δ ≥
`windowMs` entre deux passerelles ⇒ le partage ne se produit plus jamais et le
plafond redevient celui du processus, **silencieusement**. Écrite, avec ce que le
plafond VAUT quand elle est violée. Et la **clé de cache des seaux** ne portait
que le préfixe là où l'identité d'un seau est (préfixe, plafond, fenêtre) : deux
budgets de même préfixe auraient partagé le plafond du premier construit. Aucun
doublon aujourd'hui (55 mesurés) — piège, pas panne.

### Ce que ce passage a appris sur l'audit lui-même

**Six constats sur huit angles, et le plus grave était hors de mes huit
questions.** Mes angles portaient tous sur la CORRECTION du débit — composition,
dérive, collision, rendu. Aucun ne demandait « combien de temps ce chemin peut-il
prendre ? ».

> **Un auditeur à qui l'on donne la liste de ses angles rend ces angles, plus ce
> qu'il voit en passant** — et ce qu'il voit en passant vaut parfois plus que la
> liste. La liste sert à ne pas rater l'évident ; elle ne remplace pas le mandat
> « casse ce lot ». Les deux se posent ensemble, et c'est le mandat qui a rendu
> le constat n° 1.

Et **j'ai vérifié ses constats avant de les suivre** : la topologie
(`container_name` fixe, aucun `replicas`), le `server.ts`, le 2/3, les huit
budgets hors table. Tous exacts. Un rapport d'agent est un rapport, pas une
mesure — mais celui-là tenait sur les quatre points que j'ai rejoués.

## `dev` fusionnée, et pourquoi la mesure tient

Directive 2026-11-15 : la branche doit CONTENIR la tête de `dev` avant la PR, et
les gardes se rejouent sur l'arbre FUSIONNÉ.

`dev` a avancé de **5 commits, 7 fichiers**, et les sept sont du Kotlin
d'`apps/android` — **zéro fichier de la passerelle ou de `packages/shared`**.
La fusion est donc sans conflit, et la suite entière de la passerelle, lancée
avant elle, reste valide : aucun de ces fichiers n'est lu par un témoin de la
passerelle.

Ce n'est pas une dispense, c'est une mesure : `git diff --name-only
$(git merge-base HEAD origin/dev)..origin/dev`. Et la plage est à **trois
points de vue près** celle que le cycle 239 a dû corriger — `HEAD..origin/dev`
mélange les deux apports et le fait dans le sens qui accuse l'autre.

SHA de `dev` contenu : `4a4ca7fe9`.

## #22166 était un DOUBLON, et c'est la faute la plus coûteuse de ce cycle

Le rouge hérité de `Tests · web` a été diagnostiqué par un sous-agent, vérifié
par moi, classé en #22166, et commenté trois fois. **Trois issues antérieures
le portaient déjà, et une quatrième était fermée par son correctif :**

| issue | créée | ce qu'elle portait |
|---|---|---|
| #21984 | 2026-12-05 16:19 | le mécanisme (« racine React fuitée + store partagé »), **la victime exacte**, **et la garde structurelle** avec son précédent `act-leak-guard` |
| #22024 | 2026-12-05 17:46 | « la victime change à chaque exécution » — ce que j'ai présenté comme ma confirmation « plus forte qu'une comparaison à la base » |
| #22147 | fermée | le correctif, commit `23a46487b`, **13 fichiers**, exactement le recensement que mon issue publiait |

Le correctif a été écrit **avant que mon diagnostic ne commence**. C'est lui,
arrivé dans les 22 commits de `dev` que j'ai fusionnés, qui explique que
`Tests · web` soit passé au VERT sur l'arbre fusionné — et j'avais d'abord
attribué ce vert à une chance d'ordre, ce qui était faux.

Une requête d'une ligne les rend en première page :

```bash
gh api -X GET search/issues -f q='repo:isopen-io/meeshy is:issue "Tests · web"'
```

> **Le `CLAUDE.md` dit « ouvrir (ou RETROUVER) son issue ». J'ai appliqué la
> première moitié.** Un agent à qui l'on confie « diagnostique ce rouge » ne
> cherchera pas l'issue : il cherchera la CAUSE, et il la trouvera —
> correctement, longuement, et pour rien.

Et le discriminant qui aurait dû se déclencher est simple : **le rouge était
HÉRITÉ.** Un rouge hérité a préexisté à la session, donc quelqu'un a pu le voir
avant. *« Ce rouge est-il à moi ? »* et *« ce rouge est-il connu ? »* sont deux
questions ; j'ai posé la première avec un soin considérable — comparaison à la
base étape par étape, relance à l'appui, trois points de mesure — et jamais la
seconde. La première protège ma PR ; la seconde protège le temps de tout le
monde.

Ce qui survit : la **correction** du diagnostic (les victimes ne sont pas toutes
des témoins « invité » — la session invitée est le DÉCLENCHEUR), trouvée par un
troisième point de mesure qui cassait une généralisation faite sur deux. Elle ne
justifie pas l'issue ; elle justifie d'avoir vérifié les constats de l'agent au
lieu de les relayer. #22166 est fermée en doublon, la garde structurelle restant
chez #21984, qui la portait déjà.

## Suivis ouverts

- **Suivi de l'audit, point S6** (écrit sur place, sans issue) : la décision ne
  dit pas que l'alignement sur l'époque **corrèle** la frontière de TOUS les
  sujets de la flotte — son texte ne traite que le cas d'un abuseur isolé. Pour
  un seau qui borne l'épuisement de ressource, la synchronisation des frontières
  n'est pas neutre, et c'est à instruire le jour où l'on déploie N > 1.
- **#22161** (neuf) — les onze doubles INJECTÉS du limiteur, qui échappent au
  cliquet de #22029 par sa limite écrite, avec le helper qui les convertit.
- **Le cliquet du double ne juge pas les SIGNATURES** (écrit sur place, dans
  #22161) : il dérive les NOMS de la surface de la classe, donc une méthode
  rendue `async` en production et restée synchrone dans un double le laisse
  vert — mesuré dans ce lot. L'étendre demande d'EXÉCUTER le double, pas de le
  lire.
- **#22130** — les 118 doubles partiels des quatre autres modules de constantes
  pures (hérité du cycle 239, intact).
- **`Tests · web`** — SOLDÉ sur `dev` par #22147 (commit `23a46487b`, 13
  fichiers), avant ce cycle. Mon #22166 était un doublon de #21984 / #22024 et
  est fermée. La garde STRUCTURELLE reste à écrire, et vit chez #21984.
- **Le délai annoncé sur un refus est en SECONDES ENTIÈRES, plancher 1.** Un
  seau de 10 s refusé à 200 ms de sa fin annonce « 1 seconde » ; c'était « 0 »
  avant le plancher. Pas une issue : un `Retry-After` de zéro n'est pas une
  réponse.
- **La divergence de clé** entre `ReactionHandler` (`userId` résolu) et
  `AttachmentReactionHandler` (`userIdOrToken`) : antérieure, intacte.
- **`LOCATION_LIVE_STOP` est idempotent sans le savoir** (cycle 238) : inchangé.
- **#22060**, **#21993**, **#21661**, **#21721**, **#21625 point 2**, **#21683** —
  hérités des cycles 232-239, intacts.
