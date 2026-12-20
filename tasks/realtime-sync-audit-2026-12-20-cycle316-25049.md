## Cycle 316 — un état de remise inconnu gelait le fil ENTIER, pas sa bulle (#25049)

**Date** : 2026-12-20 · **Branche** : `claude/exciting-planck-57r12o` ·
**Issues** : #25049 (soldée), #25058 (ouverte) ·
**Lot précédent de la routine** : #24931 / #24932 (cycle 315), dont ce lot prend
le dépôt — pas la suite directe, voir ci-dessous.

### Le relevé d'entrée

| question | commande | verdict |
|---|---|---|
| `dev` est-elle verte ? | `node scripts/ci/dev-verte.mjs` | **0 — VERT**, verdict `success` du 2026-12-20T01:50:29Z, sha `c6cdb1b1`, run 50567059833 (21 commits depuis, dont il ne dit rien) |
| les suivis du cycle 315 sont-ils pris ? | `lot-libre.mjs 24931` et `24932 --moi claude/exciting-planck-57r12o` | **TU CÈDES** — les deux réclamées par la PR #25048, déclarée 2026-12-20T00:04:36Z |
| le lot retenu est-il pris ? | `lot-libre.mjs 25049 --moi …` | **0 — LIBRE** |
| et ses chemins ? | `lot-libre.mjs 25049 --chemins …MessageState.swift …MessagePersistenceActor.swift …+Reads.swift` | **0 — aucune branche vivante n'écrit** (relevé complet, distant rafraîchi) |

**Les deux suivis que le cycle 315 avait nommés étaient déjà pris, et c'est le
corollaire d'asymétrie qui a tranché** (#5243) : la PR #25048 les réclamait
depuis 2 h 42, elle avait déjà écrit. Ce cycle a donc pris le lot que **la même
PR venait de DÉPOSER** — #25049, ouverte en soldant #24931. La chaîne de la
routine ne passe pas toujours par l'issue suivante : elle passe par ce qui est
libre.

### Le fait

`MessageRecord.state: MessageState` est le **seul enum persisté non optionnel**
de la table `messages` (mesuré : les 60 autres colonnes sont scalaires ou
optionnelles), et `MessagePersistenceActor.messages(for:before:after:limit:)` la
relit par `fetchAll`. Une ligne gravée avec une valeur que ce build ne connaît
pas faisait **lever la lecture** — et ce n'est pas la bulle fautive qui
disparaissait, c'est **le fil entier de la conversation**.

Aucun cas n'a jamais été retiré de `MessageState` : il n'y avait pas de défaut
en production. Ce qui manquait est la **propriété**.

### Ce que ce cycle a décidé CONTRE la demande de l'issue

L'issue proposait deux branches, et nommait la première : généraliser la purge
d'`outbox` (#24931) à toute table portant un enum, `OutboxUnknownKindPurge`
devenant « sa première projection ». **Rejeté sur le fond.**

> **La même forme de risque appelle deux remèdes opposés, et c'est la VALEUR de
> la ligne qui tranche, pas la forme du risque.** Une ligne d'outbox dont le
> genre est inconnu ne peut être dépêchée par personne : elle ne vaut rien, donc
> on la jette. Un message porte le TEXTE de l'utilisateur, et son état de remise
> n'est qu'une décoration de sa bulle : jeter la ligne coûterait le contenu pour
> une décoration illisible.

Chercher « le site unique » était juste ; se tromper d'opération ne l'était pas.
Le site unique à chercher ici est celui du REPLI.

Et le repli a une vertu que la purge n'a jamais : **il est réversible.**
`fromDatabaseValue` ne réécrit rien, donc la valeur inconnue reste sur le disque
— réinstaller le build qui la connaît la retrouve intacte. Un repli de LECTURE
n'est pas une migration.

### Le lot

- `MessageState+Database.swift` — le repli, et les trois raisons écrites à côté
  de la déclaration.
  - **`.sent` est le seul état NEUTRE**, et c'est l'interface qui le dit :
    `.draft` / `.queued` / `.sending` sont les `optimisticStates` de la liste
    (`MessageListViewController:419`), donc la bulle y tournerait indéfiniment
    pour un envoi que personne ne reprendra ; `.failed` afficherait une erreur
    sur un message probablement remis **et inviterait à le RENVOYER** — un
    doublon payé pour une décoration.
  - **Les DEUX chemins de décodage sont fermés.** `MessageRecord` est un record
    GRDB *et* `Codable` : selon la colonne et la version de GRDB, une ligne se
    décode par `DatabaseValueConvertible` ou par `Decodable`. Fermer un seul
    aurait fait tenir la propriété par la cuisine interne d'une dépendance, que
    rien dans le dépôt ne garde — et le témoin serait passé au vert sans que la
    propriété tienne, selon la version résolue par SPM.
- `MessageState.swift` — `CaseIterable` (dont dérive la non-vacuité du témoin) et
  le doc-comment qui dit qu'un retrait de cas est une **migration, jamais un
  `sed`**. C'est la seconde branche de l'issue tenue EN MÊME TEMPS que la
  première : la propriété existe, *et* la marche à suivre est écrite là où on la
  lira.
- ADR `2026-12-20-une-valeur-d-enum-persiste-inconnue-se-replie-a-la-lecture-elle-ne-purge-pas-25049.md`
  + son entrée dans `decisions.md`.

### Mesures (arbre fusionné avec `dev` `baee15c1445`, directive #18654)

| gate | résultat |
|---|---|
| `check_house_rules.sh` | **vert** — 42 règles tenues |
| `check_cohesion_budget.sh` | **vert** — 259 fonctions > 80, 28 types > 1 500, **aucun contrevenant neuf** |
| `check_test_registration.sh` | **vert** — 2 385 fichiers, tous inscrits |
| compilation + suites Swift | **CI seule** — ni `swift` ni `xcodegen` en conteneur Linux (#6839) |

Le journal a failli coûter un rouge : le premier jet écrivait
`Logger(subsystem:)`, que la règle maison `logger-subsystem` n'exempte que pour
`MeeshyLog.swift`. `Logger.messages` (`MeeshySDK/Core/Logging.swift`) existait
déjà — **un logger neuf aurait été une catégorie de plus pour une ligne
qu'on lit avec celles des messages.**

### Le verdict, sous `PR_CI_GEL` — et l'ordre que ce cycle a payé pour apprendre

`CI / iOS / iOS SDK` ont conclu **`skipped`** sur la PR #25057, comme sur les
quatre autres PR ouvertes du dépôt : la CI des PR est gelée, et `skipped` n'est
pas un verdict. La preuve passe par un `workflow_dispatch` sur la tête de la
branche — **une seule fois, après avoir ARRÊTÉ l'arbre**, parce que le groupe de
concurrence porte `cancel-in-progress` hors de `dev` et que la poussée suivante
détruirait le verdict (leçon du 2026-12-19, lot #24770). Ce rapport est donc
écrit et poussé AVANT le dispatch, pas après.

**Et c'est là que ce cycle s'est trompé d'arbre.** Le premier dispatch (03:03,
trois workflows) portait sur une base de 02:59. Les runners Mac ont mis
**90 minutes** à venir — cinq runs plus anciens devant — et pendant ce temps
`dev` a pris **17 commits**, dont la PR #25048, qui écrivait le voisinage
immédiat du lot. Même verts, ces runs n'auraient rien prouvé de l'arbre que la
PR allait fusionner. À 04:31, une autre session a annulé une volée de runs iOS
pour libérer les Mac au profit de `dev` : mes deux runs macOS sont partis avec,
`cancelled` sur la compilation et **`failure` sur leur agrégateur** — la forme
exacte d'un lot cassé, pour une cause qui ne lui appartient pas.

> **L'ordre n'est pas « geler, dispatcher, puis fusionner `dev` » mais
> « fusionner `dev`, geler, dispatcher ».** #18654 dit QUEL arbre prouver,
> #24770 dit COMBIEN de fois ; jouer la seconde sans la première paie un verdict
> complet pour un arbre hypothétique. Le signe se mesure :
> `git rev-list --left-right --count HEAD...origin/dev` rend un nombre à droite
> au moment de dispatcher. Leçon :
> `tasks/lessons/2026-12-20-un-dispatch-lance-avant-la-fusion-de-dev-prouve-un-arbre-que-la-pr-ne-fusionnera-pas.md`.

Le verdict retenu porte donc sur l'arbre FUSIONNÉ (`dev` `baee15c1445`) : `CI`
était verte sur la base précédente (18 jobs verts, 8 sautés, dont
« Gardes iOS (texte, ubuntu) » et « Gardes du dépôt »), et le dispatch final
rejoue ce qui compte sur l'arbre qui fusionnera.

### Dimensions

**9** (compatibilité — un appareil qui a gravé une valeur partie reste
utilisable, et la valeur survit pour le build qui la connaît), **11**
(maintenabilité — la propriété vaut pour un site, et la marche à suivre est
écrite à la déclaration), **1** (sécurité — un fil illisible pousse l'app à
retomber sur le réseau pour du contenu qu'elle a déjà en cache).

**Non mûre** : la propriété est tenue **pour cette colonne**. Aucune garde ne
dérive, pour l'ensemble des records GRDB, les colonnes d'enum non optionnelles,
et n'exige d'elles un repli ou une purge déclarée — **deux sites corrigés à la
main ne font pas une propriété, ils font une liste de deux** (leçon 261). C'est
#25058, avec la forme de la sonde générique qui répond sans nommer de colonne :
`E.fromDatabaseValue("__no_version_ever_shipped__".databaseValue) != nil`.
