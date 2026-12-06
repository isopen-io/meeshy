# Cycle 243 — Le plafond des mots visibles n'était interrogé qu'au franchissement ; trois vues dormaient au-dessus du leur, gate vert (#22433)

**Date** : 2026-12-06 · **Branche** : `claude/exciting-planck-prs6zg` ·
**Issue** : #22433 · **Milestone** : #323 ·
**Instruit par** : cycle 242 (vérifier ce que l'issue AFFIRME, et « qu'est-ce
qu'il casse à côté ? »), cycle 125 (« qu'est-ce qui part À CÔTÉ ? »),
leçon 261 (une énumération porte DEUX affirmations)

## Comment ce cycle a choisi son lot

Comme le précédent : par la première commande de la routine.

```
$ node scripts/ci/dev-verte.mjs
dev : ROUGE — verdict failure du 2026-12-06T19:36:52Z (il y a 70 min), sha b2f8222f, événement push, run 47692528698.
la branche a avancé de 43 commits depuis ce verdict — il ne dit rien d'eux.
jobs rouges : Gardes du dépôt, Qualité TS (bun), Verdict CI, Web · gardes navigateur (Playwright) · tranche 2.
```

Quatre jobs rouges, et **la phrase qui compte est la deuxième** : le verdict
porte sur un SHA à 43 commits de la tête. Un rouge de `dev` prime sur tout
suivi, mais un rouge de `dev` ne dit rien de `dev` — il dit quelque chose d'un
commit. La première chose à faire n'était donc pas de corriger les quatre
rouges, c'était de savoir lesquels existaient encore.

Trois des quatre avaient déjà été corrigés, et par l'auteur du dépôt :

| rouge | cause | état sur la tête |
|---|---|---|
| Gardes du dépôt | `check-ts-catalog-dead-entries` : 269 entrées mortes pour une référence de 267 | **corrigé** (`4daa3b3af` déclare les deux routes dans `PENDING_CLIENT_ENTRIES`) — rejoué localement : 267/267 |
| Qualité TS (bun) | `preference-labels.ts` TS2741, `attachCityToPublications` absent de `PRIVACY` | **corrigé** (`4daa3b3af`) — `tsc --noEmit` exit 0 |
| Qualité TS (bun), 2e trace | `glory-frames:check-versions` « exited with code 1 » | **jamais un rouge** : c'est l'invocation `--mutate lower-version`, dont la sortie 1 EST la preuve tenue, capturée par `|| status=$?` |
| Web · Playwright tranche 2 | « Gate des mots visibles (épure) » : `privacy` 1796 > 1743, `terms` 734 > 606 | **budgets relevés** (`4daa3b3af`) — mais voir ci-dessous |

> **Le deuxième piège de `dev-verte.mjs` n'est pas l'annulation, c'est la
> DISTANCE.** L'outil la dit en une ligne et on la lit comme un détail de
> contexte ; c'est en réalité la question première, parce qu'elle décide si le
> travail consiste à corriger ou à vérifier. Ici elle a épargné trois
> corrections sur quatre — et la quatrième n'était pas celle que le rouge
> nommait.

## Ce que le quatrième rouge cachait

`4daa3b3af` relève les deux budgets à 1796 et 734, exactement les valeurs
mesurées. Le gate repasse donc au vert, et le journal de ce commit est juste
sur ce qu'il annonce. Mais `verbosity-socle.json` — le plafond d'avant
l'épure — est resté à **1781** et **630**.

Le gate est conçu pour refuser cela. Son doc-comment : « un budget ne monte que
par une entrée `releves` […] **sans dépasser `verbosity-socle.json`** ». Et il
le refuse bien — sur la transition :

```
PR raising them (base=old) problems: 2
  - privacy : le relèvement à 1796/70 dépasse le budget d’avant l’épure (1781/98)
  - terms  : le relèvement à 734/97 dépasse le budget d’avant l’épure (630/120)
dev push (base==head) problems: 0
```

Le seul site du dépôt qui compare un budget à son plafond est `releveProblem`,
et il n'est appelé que depuis `raisedProblems`, qui sort à sa première ligne
quand aucun budget ne monte par rapport à la base. `check-verbosity.mjs` lit sa
base en `origin/dev` : **sur une poussée vers `dev`, la base EST la tête, donc
rien ne monte, donc le plafond n'est jamais interrogé.** La CI des PR étant
gelée (`PR_CI_GEL`), les deux refus ci-dessus n'ont jamais été rendus nulle
part, et aucun run futur n'avait de raison de les rendre.

> **Un plafond interrogé AU FRANCHISSEMENT ne garde pas l'état qui suit le
> franchissement.** Le franchissement est l'instant le plus court de la vie
> d'une violation : un contrôle qui ne s'exerce que là protège l'instant où
> quelqu'un regarde et abandonne tout le reste du temps. Détail :
> `tasks/lessons/un-plafond-interroge-au-franchissement-ne-garde-pas-l-etat-qui-suit.md`.

Seconde ironie de la même forme : le `if` de sortie est
`problems.length === 0 || releve === undefined`. **Une entrée `releves`
ABSENTE fait donc sauter le contrôle de plafond** — un budget sans aucune
justification était moins regardé qu'un budget justifié.

## La troisième vue, trouvée en posant la question à l'inventaire entier

L'issue nommait deux vues. La question du cycle 125 — *qu'est-ce qui part à
côté ?* — portée ici à *quelles AUTRES vues sont déjà au-dessus de leur
plafond ?* en rend une troisième :

```
views with budget ABOVE socle: 3
   login firstScreen 48 > 47
   privacy total 1796 > 1781
   terms total 734 > 630
```

`login` n'a rien à voir avec le texte légal du jour. C'est un glissement
arithmétique de **#17584** : pour un seul et même relèvement, l'entrée
`releves` du BUDGET annonce `50/48` et celle du PLAFOND `50/47`. Il dort sur
`dev` depuis #17584, dans aucun rapport.

**CORRECTION, apportée par le gate RÉEL joué en fin de lot.** Ce journal a
d'abord écrit « la mesure du gate est 50/48, le plafond porte le chiffre
fautif », en citant la capture de la CI. La capture jouée localement sur le
`dist` de ce lot rend **50/47**. Mesuré deux fois, deux runners, même vue :

| runner | `login`, premier écran |
|---|---|
| CI (run 47692528698, `b2f8222f`) | **48** |
| conteneur de session, `dist` de ce lot | **47** |

La résolution ne change pas — **relever le plafond à 48 est la seule issue
sûre**, parce que l'autre (abaisser le budget à 47, ce que la mesure locale
suggère) rendrait la CI ROUGE à 48. Mais la RAISON change : ce n'est pas « le
plafond porte le chiffre fautif », c'est **« la mesure straddle 47/48 selon le
runner, et le plafond était calé sur le bord bas »**. Un plafond doit couvrir
le bord HAUT de ce que la mesure peut rendre.

> **Et cela ouvre un piège que le gate TEND lui-même.** Il imprime, pour
> chaque vue sous son budget, `note  login : 50/47 sous le budget 50/48 —
> abaisse-le (capture-verbosity.mjs --write-budgets)`. Un contributeur qui
> suit ce conseil **sur son poste** cale le budget de `login` à 47 et remet à
> la CI, qui mesure 48, un rouge franc. Vingt vues portent cette note dans
> mon relevé. `--write-budgets` est donc sûr depuis la CI et dangereux depuis
> un poste, et rien ne le dit. C'est la cinquième espèce de rouge du
> CLAUDE.md (« LE RUNNER N'EST PAS LE MÊME ») sur un cliquet qui invite à
> écrire sa propre référence.

**C'est la violation la plus ancienne qui est la plus invisible**, et c'est
l'argument décisif contre la forme « prédicat de transition » : les deux vues
du jour auraient fini par être vues par quelqu'un relevant le budget ; `login`
non.

Trois autres vues (`settings-appareils-chiffres`, `settings-packs`,
`settings-medias`) ont un budget sans plafond : elles sont POSTÉRIEURES à
l'épure, n'ont pas de compte d'avant, et n'en reçoivent donc pas. C'est voulu
et testé.

## Le correctif

**Un site unique, sans condition de base.** Le plafond quitte `releveProblem`
pour `ceilingProblems`, appelé par `verbosityProblems` quel que soit l'état de
la base. `releveProblem` ne le regarde plus — sinon un dépassement serait
rapporté deux fois sur une vraie transition, et les témoins hérités du
relèvement motivé tombaient (vérifié : ils restent à un seul problème).

Les trois dépassements se résolvent **sans toucher une ligne de texte
produit** :

| vue | plafond | justification |
|---|---|---|
| `privacy` | 1781 → 1796 | moitié manquante du relèvement #22384 — la ville des publications n'existait pas avant l'épure, son § légal non plus |
| `terms` | 630 → 734 | idem |
| `login` | 47 → 48 (1er écran) | correction du glissement de #17584, sous #22433 |

Chacun avec son entrée `releves` (`de`, `a`, motif, issue), selon la convention
de #21170 — qui avait, lui, relevé les deux fichiers. Le motif précédent est
concaténé, jamais écrasé.

Je n'ai pas coupé de texte légal : le motif de `4daa3b3af` affirme « une
information légale due à l'utilisateur », et arbitrer la longueur d'une CGU
n'est pas à la main de ce cycle. Relever le plafond est le mécanisme que le
gate prévoit pour « un repère que l'avant-épure ne portait pas ».

## Les témoins, et celui qui compte

Sept neufs, **quatre rouges avant le correctif** :

| témoin | rouge avant |
|---|---|
| un budget au-dessus du plafond est refusé même quand la base ne change pas | `Expected length: 1 · Received: 0` |
| … au PREMIER ÉCRAN seul | idem |
| une entrée `releves` déjà fusionnée ne dispense pas du plafond | idem |
| le plafond est tenu même sans base lisible | idem |
| un budget EXACTEMENT au plafond passe | vert avant et après (borne) |
| une vue postérieure à l'épure n'en reçoit pas | vert avant et après |
| sans plafond lisible, l'invariant est sauté | vert avant et après |

**Le témoin qui compte est le premier, et sa valeur tient à sa base.** Écrit
avec une base différente de la tête, le contrôle de transition et l'invariant
d'état rendent le même verdict : aucun témoin écrit là ne peut tomber. C'est
la leçon 261 — *un témoin de RANG s'écrit sur un rang AUTRE que le premier* —
portée à une garde de cliquet : **un témoin d'invariant s'écrit sur l'état
IMMOBILE, jamais sur la transition.**

## Preuve

| gate | verdict |
|---|---|
| `verbosity-budgets.test.ts` | **32/32** (25 hérités intacts, 7 neufs) |
| les 4 témoins neufs de refus | **rouges avant le correctif, verts après** |
| simulation sur les données RÉELLES de `dev`, base == tête | **3 refus avant, 0 après résolution** |
| simulation en PR contre `origin/dev` (`socleProblems` compris) | **0 problème** |
| `tsc --noEmit` (`apps/web`) | **exit 0** |
| `check-ts-catalog-dead-entries.mjs` | **267/267, conforme** |
| `journal-one-file-per-entry-guard`, `lessons-numbering-single-key-guard` | **22/22** |
| suite ENTIÈRE `apps/web` | voir le corps de la PR |

Note de runner : mesures locales sous bun 1.4.4, la CI épingle 1.3.14
(CLAUDE.md § cinquième espèce). Rien ici ne touche `AsyncLocalStorage` ni le
contexte de hook — le code sous test est du calcul pur sur deux objets JSON.
La preuve finale reste le run de CI.

## Suivis ouverts

- **La forme n'est pas propre à ce gate.** Tout cliquet du dépôt qui compare un
  état courant à une référence lue sur `origin/dev` a la même fenêtre aveugle
  sur une poussée vers `dev`. Le discriminant est syntaxique — *la comparaison
  à la référence est-elle à l'intérieur d'un `if` qui teste un CHANGEMENT ?* —
  donc mesurable. Non mesuré ici : le faire dans le même lot aurait transformé
  une correction prouvée en énumération non mesurée (leçon du cycle 241). À
  ouvrir comme lot de balayage.
- **Les trois vues sans plafond** (`settings-appareils-chiffres`,
  `settings-packs`, `settings-medias`) sont hors plafond par construction.
  Si l'épure veut un plafond pour les écrans nés après elle, c'est une décision
  produit, pas un défaut — et elle n'a pas de mécanisme aujourd'hui.
- **SUIVI RETIRÉ, ET C'EST LA MESURE QUI L'A RETIRÉ.** La première rédaction de
  ce journal proposait un cliquet confrontant les deux fichiers de `releves` :
  « rien ne compare `verbosity-budgets.json:releves[x].a` à
  `verbosity-socle.json:releves[x].a` quand les deux portent la même issue —
  petit, syntaxique, il aurait trouvé `login` à la source ». Mesuré avant
  d'ouvrir le lot, ce cliquet rend **six faux positifs** :

  | vue | issue | budget `a` | plafond `a` |
  |---|---|---|---|
  | `child-safety` | #21170 | 751/**152** | 751/**156** |
  | `discover` | #21589 | 122/**56** | 122/**70** |
  | `download` | #21170 | 75/**31** | 75/**32** |
  | `me` | #18743 | 548/**56** | 548/**69** |
  | `privacy` | #22384 | 1796/**70** | 1796/**98** |
  | `terms` | #22384 | 734/**97** | 734/**120** |

  Dans les six, le budget est **plus serré** que le plafond au premier écran —
  ce qui est exactement ce qu'on veut. Un budget sous son plafond n'est pas une
  incohérence : c'est l'état NORMAL. Le défaut de `login` n'était pas « deux
  chiffres différents », c'était « budget AU-DESSUS du plafond », et
  l'invariant d'état de ce lot le couvre déjà entièrement. **Il n'y a pas de
  second cliquet à écrire.**

  > **Une proposition de cliquet porte une affirmation cachée — « il serait
  > vert sur l'arbre d'aujourd'hui » — et elle ne se vérifie qu'en le
  > mesurant.** C'est la leçon 261 (« une énumération porte DEUX affirmations »)
  > appliquée à un suivi plutôt qu'à une liste de sites : j'avais déduit la
  > règle d'UN cas, et le cas était le seul de sa forme. Six entrées de
  > l'inventaire disaient le contraire, à deux commandes de distance.
- **LA MESURE DE L'ÉPURE N'EST PAS STABLE ENTRE RUNNERS, et le gate invite à
  écrire sa référence depuis le poste.** Mesuré dans ce cycle sur `login` : 48
  en CI, 47 en conteneur, même vue. Deux conséquences, aucune couverte
  aujourd'hui — (a) un `--write-budgets` joué hors CI peut caler un budget SOUS
  ce que la CI mesure et rendre un rouge franc, et **vingt vues portent la note
  qui le suggère** ; (b) une vue dont le budget est calé AU RAS de la mesure
  rougira par intermittence selon le runner. Le remède n'est pas un chiffre :
  c'est soit une marge déclarée, soit un refus de `--write-budgets` hors CI,
  soit la cause de l'écart d'un mot (police, viewport, horloge) élucidée. À
  ouvrir en lot propre — je ne l'ai mesuré que sur `login`, et une énumération
  non mesurée n'a pas sa place dans un suivi (travers déjà payé une fois dans
  ce cycle, § ci-dessus).

- **Quatrième cycle de suite où le premier travail utile a été de vérifier ce
  que le rouge AFFIRMAIT** (240 : un bandeau périmé ; 241 : la prémisse, deux
  fois ; 242 : la porte désignée ; 243 : trois rouges sur quatre déjà morts, et
  le quatrième pointant un symptôme dont la cause était ailleurs).
- **Suivis des cycles précédents intacts** : **#22338** (la forme « fermeture
  distribuée » sur plus de quarante fichiers de `apps/web/src/lib`, à MESURER),
  le cliquet `mountedRef` sans `= true` dans le même effet, la colonne
  « monté sous `StrictMode` » vide partout ailleurs, la divergence de SIGNATURE
  des doubles (`TS2322`, #6160), **#22130**, C5–C7 de l'audit, **S6 du cycle
  240**, la divergence de clé `ReactionHandler` / `AttachmentReactionHandler`,
  **`LOCATION_LIVE_STOP` idempotent**, **#22060**, **#21993**, **#21661**,
  **#21721**, **#21625 pt 2**, **#21683**.
