# Cycle 237 — L'idempotence ne rendait pas le jeton qu'elle rendait inutile (#21945)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-qivmyo` ·
**Issue** : #21945 · **Suivi ouvert** : #22029

## Comment ce cycle a choisi son lot

Le cycle 236 a clos son journal sur trois suivis nommés, avec leur raison de
non-livraison. C'est la première fois dans cette routine qu'un cycle n'a pas eu
à chercher : **#21945 était instruit, borné, et son terrain libre** — mesuré
avant d'écrire une ligne, sur les 25 branches actives de l'heure :

```
pour chaque branche vivante (< 12 h) :
  git diff --name-only origin/dev...$b | grep -E 'MessageHandler|services/messaging|rate-limiter|message-ack-shaping'
→ aucune
```

Le corollaire d'asymétrie (#5243) n'avait donc rien à trancher. Le cycle 236
avait CÉDÉ ses deux rouges vivants pour cette raison exacte ; ici la mesure dit
l'inverse, et c'est la même mesure.

`dev-verte.mjs` ouvrait pourtant sur un ROUGE :

```
dev : ROUGE — verdict failure du 2026-12-05T15:01:30Z (il y a 165 min), sha 59859062.
la branche a avancé de 165 commits depuis ce verdict — il ne dit rien d'eux.
17 runs évincés depuis ce verdict (#21661).
```

**165 commits** : la phrase utile, et la raison de ne pas rouvrir les quatre
jobs qu'il nomme. Les deux rouges de garde navigateur qu'il cite sont ceux que
#21993 porte déjà.

## Le défaut

Les deux budgets d'envoi — `MESSAGE_SEND` (20/min par compte) et
`MESSAGE_SEND_PER_CONVERSATION` (10/10 s) — étaient débités **deux crans
au-dessus** de la garde d'idempotence. Le site qui SAIT qu'un envoi est un rejeu
(`MessagingService.handleMessage`, dédup précoce ou rattrapage `P2002`) ne peut
rien rendre à un seau situé chez son appelant : il ne le connaît pas.

Or « l'écriture n'a pas eu lieu » est ici le cas **NOMINAL**, et le contrat des
clients le PRESCRIT : sur un ack perdu, iOS se replie sur REST puis réémet sur
le socket **au même `clientMessageId`** — « le dedup gateway garantit l'absence
de doublon », écrit dans `MessageSocketManager+Send.swift` — et l'outbox SQLite
drainera le même message plus tard. Un seul message payait trois ou quatre
jetons pour une seule ligne écrite ; quatre messages rejoués saturaient la
fenêtre de 10 secondes, et **le message suivant — neuf — était refusé**, pendant
que le seau avait été vidé par des rejeux de messages que le serveur possède
déjà.

> L'idempotence garantit « pas de doublon ». Elle ne garantit pas « un rejeu est
> gratuit », et c'est cette seconde moitié qui décide de ce que l'utilisateur
> peut encore envoyer.

## Ce que l'issue ne prévoyait pas, et qui a décidé de la forme

L'issue proposait deux réparations et demandait d'instruire le choix. Les deux
étaient incomplètes, et c'est la troisième question qui compte :

**Un rendu INCONDITIONNEL ferait d'un rejeu une lecture de base gratuite et sans
plafond.** Le dédup précoce coûte un `findFirst` par rejeu ; un script qui réémet
le même cid indéfiniment n'aurait plus rien à payer. On aurait fermé un défaut de
budget **en ouvrant une surface d'amplification** — un échange net-négatif, et
exactement ce qu'un audit adversarial cherche sur un lot de débit.

D'où `MESSAGE_SEND_REPLAY` : 60 rendus par minute et par compte, dimensionnés
sur l'enveloppe LÉGITIME de `MESSAGE_SEND` — ses 20 messages, chacun rejoué
trois fois (ack perdu ⇒ repli REST ⇒ réémission socket ⇒ drain de l'outbox). Pas
un de plus.

Deux propriétés de cet arbitrage, et ce sont elles qui le rendent livrable seul :

- **La dégradation est MONOTONE.** Allocation épuisée ⇒ le comportement redevient
  exactement celui d'avant ce lot. Un lot de budget qui ne peut pas être pire que
  l'état qu'il remplace n'a pas de pire cas à instruire.
- **L'allocation décide du RENDU, jamais de ce qui est SERVI.** Aucun refus neuf,
  aucun code client à lire, aucune moitié cliente à livrer — à l'inverse de
  #21944, dont la moitié iOS est encore ouverte. Un rejeu reste toujours honoré
  par la ligne existante.

> **Devant un correctif de budget, la question n'est pas seulement « le jeton
> est-il rendu au bon moment ? » mais « que devient GRATUIT quand je le
> rends ? »** — et elle se répond en comptant ce que coûte le chemin qu'on vient
> de dispenser de payer.

### Et le lot dit ce qu'il OUVRE, pas seulement ce qu'il rend

Dispenser un rejeu de payer élève le plafond du chemin d'envoi, par compte et
par minute : **20 → 80** (20 envois écrivants + 60 rejeux en lecture de dédup
seule). Un plafond **quadruplé** sur les lectures de dédup, borné, par compte,
et sous le limiteur global de 300 req/min par IP.

> **Un lot de budget qui annonce ce qu'il rend sans annoncer ce qu'il ouvre ne
> se relit pas.** Le chiffre n'est pas une concession à un auditeur : c'est la
> seule forme sous laquelle l'arbitrage « 60 est-il le bon nombre ? » peut être
> contesté par quelqu'un d'autre que son auteur.

## La forme : une identité de fenêtre, parce qu'une seconde lecture ne peut pas la dire

`SocketRateLimiter.spend()` est `checkLimit` **qui dit en plus quelle fenêtre il
vient de charger** ; `checkLimit` en devient la projection booléenne, pour la
douzaine de gestes qui n'ont rien à rendre.

Ce n'était pas un confort. `getRateLimitInfo` appelé juste après un débit **ne
peut pas DIRE s'il regarde la même entrée** : sur une fenêtre fixe, l'entrée peut
avoir roulé entre les deux appels, et le `resetTime` *fabriqué* de la branche
« entrée absente » ressemble trait pour trait à celui d'une entrée vivante. Un
rendu adossé à cette lecture créditerait, de temps en temps et sans trace, une
fenêtre qui n'a jamais chargé le jeton.

`giveBack(key, config, spentWindow)` est donc un **NO-OP** dès que l'identité ne
correspond plus — même arbitrage que « un débit que Redis n'a pas compté ne se
rend jamais » (#20795) : *un rendu échoue en rendant MOINS, jamais en rendant
plus.*

Et le site est **UNIQUE** : `socketio/utils/message-send-budget.ts`. Les deux
transports socket portaient la même paire de gardes COPIÉE, sous deux noms de
variable (`convRateLimitKey`, `convRateLimitKeyWA`) — **c'est cette duplication
qui a laissé le rendu manquer aux deux à la fois**, et la mutation 6 ci-dessous
le prouve en le retirant d'un seul des deux.

## Preuve

| porte | mesure |
|---|---|
| `message-send-budget.test.ts` | **8 témoins** (neufs) |
| `socket-rate-limiter.test.ts` | **26 témoins** (5 neufs) |
| `MessageHandler.test.ts` | **150 témoins**, dont 4 neufs sur le rendu |
| `src/socketio/handlers/__tests__/MessageHandler*` | **266 / 266** |
| `src/__tests__/unit/handlers/MessageHandler*` | **199 / 199** |
| `tsc --noEmit` (passerelle) | **0** |

**Six mutations, six témoins qui tombent — un par propriété.** Aucune n'en fait
tomber deux au même endroit, ce qui atteste que les témoins pinnent des
propriétés distinctes et non une implémentation :

| mutation | ce qui tombe |
|---|---|
| aucun rendu | « un rejeu rend les deux jetons », « rendu deux fois », « seau séparé » |
| rendu qui ignore l'identité de la fenêtre | « une fenêtre roulée ne reçoit pas le jeton » |
| rendu non borné par l'allocation | « le rendu est borné par l'allocation » |
| handler : rendu retiré du transport TEXTE | « un rejeu rend les deux jetons » |
| rendu qui ignore `isDuplicate` | « un envoi neuf ne rend rien » |
| handler : rendu retiré du transport PIÈCES JOINTES | « le transport des pièces jointes rend aussi » |

### Un témoin RELATIF passait dans les deux sens, et c'est la mutation qui l'a dit

Le témoin du rendu borné assertait d'abord
`count === countAfterAllowance + 1` — **une forme relative, compatible avec le
défaut ET avec sa réparation** : sans aucun rendu, `countAfterAllowance` vaut 60
et l'assertion tient à 61 ; avec le rendu, elle vaut 0 et tient à 1. La mutation
1 l'a laissé VERT, et c'est le seul instrument qui pouvait le dire. Réécrit en
ABSOLU (`toBe(0)` puis `toBe(1)`), il tombe.

> **Un témoin dont l'attendu se calcule depuis l'état mesuré ne mesure rien.**
> C'est la famille des six `expect.objectContaining` du cycle 236 — « permissives
> par construction, elles gelaient le défaut en ayant l'air de le garder » — sous
> une autre orthographe : non pas une assertion qui n'interdit aucune clé, mais
> une assertion dont la référence bouge avec le défaut.

## Les sept harnais qui rougissaient, et les 81 qui se taisent

Ajouter un budget au module a fait tomber **sept suites** d'un coup. La cause
est le patron que le `CLAUDE.md` de la passerelle nomme depuis le cycle 91 — « un
double PARTIEL d'un module perd en silence tout ce que le module GAGNE » — dont
il compte déjà trois exemplaires. En voici un **quatrième, à 81 exemplaires** :

```ts
SOCKET_RATE_LIMITS: { MESSAGE_SEND: 'message:send' }   // un budget sur trente-cinq, et ce n'est pas un config
```

Les sept sont réparées à la forme prescrite (`jest.requireActual` + surcharge
ciblée de `getSocketRateLimiter`). Les autres sont **des pièges armés, pas des
pannes** — aucune n'exerce le chemin d'envoi — et relèvent de **#22029**, avec
son cliquet.

### Et le relevé de ces harnais était faux, par son PATRON

Le premier balayage a rendu **une** suite. La suite ENTIÈRE en a rendu **six**.
L'écart n'est pas une régression : les cinq manquantes mockent le spécificateur
`.js` (`socket-rate-limiter.js'`), et le patron cherchait `socket-rate-limiter'`
— quote de fin comprise.

> **Un relevé qui porte une affirmation d'exhaustivité se vérifie sur son PATRON
> avant d'être cru.** Leçon 261 appliquée à un `grep` : « cette règle gouverne-t-elle
> un autre TYPE de site, et mon discriminant le voit-il ? ». Ici le type était
> une orthographe de chemin, et j'ai conclu « une seule suite affectée » à voix
> haute avant de le vérifier.

Et le même cycle a reproduit, en plus petit, l'erreur du cycle 236 sur les
verdicts : une première lecture du journal de suite complète annonçait **un
seul** rouge, parce que le log avait été TRONQUÉ et que ses lignes de résumé
manquaient. **L'absence d'une ligne `Test Suites:` n'est pas un vert** — c'est
une mesure qui n'a pas eu lieu.

## Ce que ce cycle n'a PAS trouvé, et qui compte

Le chemin du rendu a été relu contre les quatre questions que le dépôt pose à un
correctif de protection (cycles 121-125), transposées au budget :

- **que transporte-t-il À CÔTÉ ?** Rien : `giveBack` ne touche qu'un compteur,
  et aucun champ ne voyage vers un client.
- **qui LIT ce qu'il décide ?** Personne côté client, par construction — c'est la
  propriété qui rend le lot livrable sans moitié cliente.
- **le rendu a-t-il le DROIT d'être là ?** Deux verrous : `isDuplicate` (posé par
  les deux chemins de dédup, jamais par un appelant) et l'identité de fenêtre.
- **cette entité a-t-elle une JUMELLE ?** Oui, et c'est la limite du lot : la
  route REST `POST /messages` n'a **aucun** budget par compte à rendre — « the
  global 300 req/min limiter is the only guard », écrit dans le `CLAUDE.md`.
  Rien à rendre là où rien n'est débité ; le jour où un budget y est posé, il
  naîtra avec cette question.

## La question généralisée, et ce qu'elle a rendu

Le lot fermé, la question qui le généralise se pose en une commande : **quel
autre budget du temps réel est débité au-dessus d'une garde qui rend l'écriture
inutile ?** Posée aux ~40 sites de débit de `src/socketio/`, elle rend une
famille de **quatre handlers, huit branches** — `ReactionHandler`,
`PostReactionHandler`, `CommentReactionHandler`, `AttachmentReactionHandler`,
chacun avec sa branche `unchanged` (ajout) et sa branche « already absent »
(retrait), toutes **sous** leur `checkLimit`.

Ce qui rend le constat solide plutôt que théorique : **le dépôt NOMME la
population concernée sur le site même du défaut.** Le commentaire de
`ReactionHandler:141` énumère les causes du no-op — « optimistic-UI double-fire,
**a socket retry after a lost ACK**, or a second device echoing the same tap » —
et le rejeu n'est pas une hypothèse : l'outbox iOS porte une sorte
`.sendReaction` avec sa politique de réessai, aux côtés de `.sendMessage`. **La
garde d'idempotence a été écrite EN CONNAISSANCE du rejeu ; c'est le budget, dix
lignes plus haut, qui l'ignore.**

Et la sévérité est **plus basse**, ce qu'il faut dire plutôt que taire :
`REACTION_ADD` est à 30/min contre 10/10 s pour le seau de conversation, donc la
saturation par rejeux est bien plus dure à atteindre. **Piège armé et
imprécision de budget, pas panne mesurée.** → **#22036**.

> **Un lot ne se termine pas à son correctif : il se termine quand la question
> qui l'a produit a été posée aux voisins.** Celle-ci ne coûtait qu'un `grep` et
> une lecture — et elle a rendu quatre sites que trois cycles d'audit du chemin
> d'envoi n'avaient pas vus, parce qu'ils cherchaient des DOUBLONS, pas des
> DÉBITS.

## Les trois cliquets rouges de MON fait, et pourquoi la suite ENTIÈRE était nécessaire

Les suites ciblées étaient toutes vertes. La suite complète, rejouée dans la
forme de la CI (`--shard=n/3`, `--maxWorkers=2`, séquentiel — **3 336 suites,
48 192 témoins**), a rendu neuf rouges : six de la famille documentée du
conteneur (`heif-convert`, `avifenc`, `jpegtran` ABSENTS, discriminant rejoué) et
**trois de ce lot** :

| cliquet | ce que j'avais fait |
|---|---|
| `gateway-test-file-size-budget` règle 3 | +100 lignes dans `MessageHandler.test.ts` (3 082, **déjà hors budget**) et +11 dans `core.test.ts` |
| `journal-one-file-per-entry-guard` | titre de la décision en `#` + neuf `##`, là où le cliquet exige un `## ` UNIQUE |
| `tsc-never-loaded-tests-ratchet` | **84** erreurs hors codes muets contre un plafond de **76** |

> **J'avais appliqué la règle « on extrait d'abord, on ajoute ensuite » au
> fichier de PRODUCTION et pas à ses SUITES.** `MessageHandler.ts` DIMINUE
> (2 116 → 2 110) — je l'avais vérifié, et j'en avais tiré la conclusion que le
> lot respectait le budget. La règle vaut identiquement des fichiers de test
> (#4531, 1 000 lignes), et rien dans ma vérification ne regardait de ce côté.
> **Vérifier une règle sur l'exemplaire auquel on pense d'abord n'est pas la
> vérifier.**

Et la contrainte a rendu l'instrument MEILLEUR, ce qu'il faut dire plutôt que de
la subir : extraits dans `MessageHandler.replayBudget-21945.test.ts`, les
témoins du rendu sont **cinq** au lieu de quatre — « la fenêtre chargée voyage
avec le rendu » y devient un témoin à elle, au lieu d'une assertion de plus dans
un autre. Je ne l'aurais pas découpé de moi-même.

Le troisième a UNE cause pour ses huit erreurs : **`jest.requireActual()` est
typé `unknown`, donc l'étaler rend `TS2698`.** Les huit sites où j'ai remplacé un
double partiel le castent désormais ; remesuré : **76 / 76, zéro dans mes
fichiers**. La réparation d'un patron connu en a réveillé un autre, un étage de
typage plus bas.

### Et deux faux rouges, de deux espèces différentes

- **Un premier passage en UNE passe a rendu deux rouges qui étaient des
  travailleurs tués par l'OOM** (16 Go, quatre cœurs) — les deux suites passent
  seules. Le découpage en tranches les fait disparaître. **Une sixième espèce de
  faux rouge local à ranger près des cinq du `CLAUDE.md` racine** : non pas un
  artefact périmé, un binaire absent, le runner ou l'outillage de garde — mais la
  MACHINE, qui rend un rouge portant le nom d'une suite innocente.
- **Et le premier journal de cette suite complète annonçait UN seul rouge**,
  parce que le log avait été tronqué et que ses lignes de résumé manquaient.
  **L'absence d'une ligne `Test Suites:` n'est pas un vert** : c'est une mesure
  qui n'a pas eu lieu.

## Ce qui BLOQUE la fusion, et qui n'est pas de ce lot

`dev` est ROUGE (verdict `schedule`, 250 commits depuis), et les deux rouges de
la PR sont les siens — cette PR ne touche AUCUN fichier de `apps/web` :

| gate | cause, mesurée sur `dev` nu | propriétaire |
|---|---|---|
| `Tests · voie de parité` | `--color-ios-bg` référencé (`calls-parts.tsx`, #21935) et **déclaré nulle part** | `claude/web-ux-appels` — **a déjà la réparation** |
| `Qualité TS` | `HTMLElement.prototype.animate = original` dans un `finally` (#21983) : deux OMBRES, le défaut des 200 rouges de #21658 | **personne** → **#22044** |

Le second est le cas intéressant : **la branche qui écrit ce fichier ne le répare
pas** (mesuré : elle conserve le motif à ses lignes 54 et 61). Sa fusion ne
rendra donc pas `dev` verte. Un `finally` qui réassigne a l'air d'un rendu
irréprochable — et c'est exactement la forme interdite, parce qu'`animate` vient
de l'HÉRITAGE.

> **La règle d'asymétrie dit qui CÈDE, elle ne dit pas que quelqu'un REPREND.**
> Les deux terrains sont écrits par des branches vivantes, donc je cède les
> deux ; mais seule la première porte sa réparation. Céder sans ouvrir l'issue
> aurait laissé un rouge que personne ne tient — « ce qui restait à faire n'était
> pas le correctif, c'était de le DIRE » (clôture du cycle 236), et le dire
> inclut **vérifier que le propriétaire répare vraiment**, pas seulement qu'il
> existe.

**La PR n'est pas fusionnée, et aucun gate n'est contourné.**

## Le troisième rouge, que ce cycle a refusé d'attribuer

`Web · gardes navigateur · tranche 3` a échoué sur `check-calls-effects.mjs`
(« element is not stable » sur un item de carrousel, 320×568 sombre). J'ai
d'abord conclu « troisième rouge de base » — trois raisons de croire
convergeaient : mon diff est VIDE dans `apps/web`, les deux derniers commits du
composant sont des lots de MOUVEMENT fusionnés le jour même (dont un qui passe
`active:scale-95` à une transition de `scale`, ce qui produit exactement ce
symptôme), et **aucune branche vivante** n'écrit ces fichiers.

Le gate rejoué localement a rougi. **Ce n'était pas une reproduction** : il
tombait sur `waiting for locator('[data-row] a')`, sur une douzaine
d'invariants — une autre cause. Le gate sert `apps/web/dist/`, un bundle
CONSTRUIT, et le mien était périmé. Après `bun run build` : **VERT, exit 0**.

**Aucune issue ouverte** : pas de cause reproductible, et une issue qui affirme
une cause non mesurée coûte plus qu'une issue absente. Pas « flake » non plus —
ce n'est pas une cause racine.

> **Un rouge local qui tombe AILLEURS n'est pas une confirmation**, et le
> symptôme du faux positif est précis : *trop d'invariants tombent, et pas celui
> qu'on cherchait*. Leçon :
> `tasks/lessons/un-rouge-local-qui-tombe-AILLEURS-n-est-pas-une-confirmation.md`,
> qui ajoute `apps/web/dist` aux trois artefacts du `CLAUDE.md` racine.

## Bilan des QUATRE rouges rencontrés, et la discipline qui les a triés

| job | reproduit ? | verdict | suite |
|---|---|---|---|
| `Qualité TS` | oui, sur `dev` nu | **base**, SANS propriétaire — et il SAUTE toute la matrice de tests | **#22044** |
| `Tests · voie de parité` | oui, sur `dev` nu | **base**, propriétaire **a** la réparation | — |
| `gardes navigateur · tranche 1` | **oui**, `dist` frais | **base**, propriétaire ne la répare PAS | **#22060** |
| `gardes navigateur · tranche 3` | **non** — vert en local sur `dist` frais | **non attribué** | aucune issue, délibérément |

Aucun des quatre ne touche un fichier de ce lot (`git diff --name-only
origin/dev...HEAD -- apps/web` → VIDE).

**Deux leçons se sont confirmées l'une par l'autre, dans le même quart d'heure :**

1. *Avoir un propriétaire n'est pas avoir une réparation.* Vrai de #22044 (la
   branche vivante garde le motif fautif) ET de #22060 (la branche vivante ne
   touche pas le bloc). Sur la `voie de parité`, en revanche, le propriétaire
   AVAIT la réparation. Les trois cas se ressemblent de l'extérieur — « quelqu'un
   écrit ce fichier » — et se tranchent en lisant ce que la branche fait du bloc
   EN CAUSE, jamais du fichier.
2. *Un rouge local qui tombe AILLEURS n'est pas une confirmation.* La tranche 3
   avait tout pour être attribuée — hypothèse mécaniste plausible, aucun
   propriétaire, rouge local au bon gate — et la mesure l'a réfutée. Le
   discriminant était de comparer les MESSAGES d'échec, puis de construire
   `apps/web/dist`.

> **Le coût de l'honnêteté s'est payé dans les deux sens le même jour** : elle a
> fait OUVRIR une issue (#22060, reproduite) et RENONCER à une autre (tranche 3,
> non reproduite). Une routine qui n'ouvre que des issues, ou n'en ouvre aucune,
> n'a pas mesuré — elle a choisi un biais.

## Suivis ouverts

- **#22060** (neuf) — la transcription d'une fiche d'appel qui ne rend jamais son titre : tranche 1 rouge, reproduite, sans réparation en vue.
- **#22044** (neuf) — l'ombre de prototype qui tient `dev` rouge sur `Qualité TS`, sans propriétaire. **Bloque la fusion de ce lot.**
- **#22036** (neuf) — ci-dessus : quatre handlers de réaction, huit branches
  idempotentes dont le jeton reste dépensé.
- **#22029** (neuf) — 81 harnais au double partiel de `socket-rate-limiter`,
  plus le cliquet qui les tient.
- **#21946** — la fenêtre des deux budgets vit dans une `Map` d'INSTANCE : le
  plafond est celui du PROCESSUS. **Ce lot ne le corrige pas et ne le masque
  pas** : `giveBack` est `async` par contrat pour que le portage Redis ne change
  pas la forme de ses appelants, et c'est tout ce qu'il lui doit.
- **#21944, moitié CLIENTE** — iOS doit cesser d'écraser un refus porteur d'un
  code en `nil` et d'enchaîner sur REST. Intacte (ce conteneur ne compile pas
  iOS).
- **#21993** — la rangée d'actions à 320 px (cible inerte sur `/u/`, défilement
  latéral sur cinq routes dont `/feed`). Intacte.
- **#21661**, **#21721**, **#21625 point 2**, **#21683** — hérités des cycles
  232-236.
