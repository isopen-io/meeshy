## Cycle 309 — « au repos » avait sept définitions, et quatre regardaient ailleurs (#24609)

**Date** : 2026-12-19 · **Branche** : `claude/exciting-planck-uayhdv` ·
**Issues** : #24715 (ouverte et **cédée**), #24609 (ouverte par le cycle 307, soldée ici) ·
**Lot précédent de la routine** : #24670 (cycle 308)

**D'où vient le lot.** Du relevé d'entrée, deux fois. `dev-verte.mjs` rend ROUGE
et nomme deux jobs ; le premier (`Web · gardes navigateur · tranche 1`, le champ
de 14 px du cycle 308) était déjà corrigé sur la tête de `dev`. Le second a mené
au lot cédé ci-dessous. Le lot LIVRÉ, lui, était **déposé** : le cycle 307 avait
ouvert #24609 en nommant la famille qu'il laissait entière.

### Ce qui a été cédé, et ce que la cession a appris

`dev` ne compilait plus sur Android : `:feature:chat:compileDebugKotlin` rendait
deux `Unresolved reference 'using'` — `using` est un membre
d'`AnimatedContentTransitionScope`, et `composerBandTransform` est de haut
niveau. Diagnostic fait, issue #24715 ouverte, correctif poussé, PR #24718.

**Une autre session a livré le même correctif, au même mécanisme, quatre minutes
après que `lot-libre.mjs` m'eut répondu LIBRE** — et sa réponse était exacte : la
branche `claude/android-barre-compteur` n'a touché `ComposerFieldBand.kt` qu'à
23:48, après mon relevé de 23:44. Corollaire d'asymétrie : je cède.

> **Pour un rouge de `dev`, le signal de réservation est le WORKFLOW qui rougit,
> pas le fichier qui rougit.** Une session qui répare un rouge de CI passe
> l'essentiel de son temps à diagnostiquer, donc **sans avoir écrit le fichier
> coupable** : elle n'est visible que dans les runs du workflow en défaut, où
> celle-ci relançait `android.yml` depuis trente minutes. Leçon :
> `tasks/lessons/2026-12-19-un-rouge-de-dev-se-reserve-par-son-run-pas-par-son-fichier.md`.

À noter, et c'est le fait qui a produit le rouge d'origine : la PR #24687 l'a
introduit et la PR #24703 l'a réparé, **toutes deux fusionnées avant le verdict
d'`android.yml`** (son run était encore en file à la fusion). `pr-verte.mjs`
aurait rendu 3 dans les deux cas — un check `queued` n'est pas vert, et
« Verdict CI » était `skipped`. L'outil existe et dit juste ; il n'a pas été
joué. `dev` n'a par ailleurs **aucun contrôle de statut requis** (mesuré :
`/branches/dev/protection/required_status_checks` rend 404), donc rien ne
l'empêche mécaniquement — c'est une décision de dépôt, consignée en #24737.

### Le lot livré — la question n'était pas « attend-on ? » mais « attend-on QUOI ? »

#24609 demande que chaque mesure d'une cible de 44 attende le repos. Remesuré
avant d'être cru (leçon 261) : **28 fichiers, 64 sites** mesuraient sans
attendre, là où l'issue en annonçait « ~30 sites, 25 fichiers ».

Mais le balayage a rendu autre chose, et c'est le cœur du lot : **dix-huit
fichiers attendaient déjà « que ça ne bouge plus », avec sept prédicats
distincts**, et les deux cas qui comptent tombaient de part et d'autre.

| prédicat trouvé dans le dépôt | une PULSATION | une TRANSITION CSS en cours |
|---|---|---|
| `playState !== 'running'` | jamais au repos (attend le délai) | retenue ✓ |
| `… \|\| iterations === Infinity` | au repos ✓ | retenue ✓ |
| `… \|\| endTime === Infinity` | au repos ✓ | retenue ✓ |
| `!(a instanceof CSSTransition) \|\| …` | jamais au repos | **ignorée** ✗ |
| `a instanceof CSSTransition \|\| … \|\| endTime === Infinity` | au repos ✓ | **ignorée** ✗ |
| `getAnimations().length === 0` | jamais au repos | retenue ✓ |
| `playState === 'finished'` | jamais au repos | retenue (mais une annulée non plus) |

**Quatre de ces copies écartaient les transitions CSS** — c'est-à-dire
précisément le mouvement par lequel une couche ENTRE (`--layer-scale: 0.85` est
une transition), et que leur propre commentaire disait attendre : *« les rails
glissent (300 ms) : on mesure posés, jamais en route »*. La même ligne, copiée
dans trois fichiers d'appel, plus une quatrième variante.

**Et le site unique se trompait de l'autre côté.** Son doc-comment affirmait que
« le délai est la seule borne qui ne dépende pas de deviner » quelles animations
sont infinies. Il n'y a rien à deviner : `getComputedTiming()` rend
`iterations: Infinity`, et **deux gardes du dépôt le demandaient déjà**. Ce que
ce choix coûtait : sur toute page portant une pulsation (point de présence,
anneau d'attente), chaque appel attendait **3 000 ms pleines** puis relevait
quand même — verdict juste, prix d'une seconde par mesure, et un délai épuisé
**indiscernable d'une animation réellement bloquée**.

### Ce que le lot fait

Un prédicat, `pageAuRepos`, exporté *parce qu'il ne lit que des globales* : il
part dans la page, et se joue donc sur un `document` simulé, sans navigateur.
Une pulsation est au repos (elle ne finira pas) ; une transition finie en cours
ne l'est pas. `auRepos(page, { selecteur, timeout })` le pose, et un garde qui
n'attend qu'une famille de couches le DIT (`'[data-call-rail]'`) au lieu de
réécrire la loi.

Côté gardes : **22 fichiers** passent par `auRepos`, posé dans le RELEVÉ et non
au gate — `readBox`, `boxOf`, `sizes`, `railsOf`, `rowState`, `targetSizesOf`,
`barReach`, `measure`, `rowsOf` l'attendent eux-mêmes, donc aucun appelant n'a à
s'en souvenir. **Six déclarent par écrit pourquoi ils n'en ont pas besoin** :
trois gardes de la vitrine ouvrent des documents PRÉRENDUS sans script de page,
`check-phone-frame` et `lib/access-column` attendent par **stabilité de valeur**
(deux lectures identiques — plus fort qu'une mise au repos), et
`lib/chrome-confinement` est un verdict pur qui reçoit un rect.

### Le cliquet, parce qu'une liste refermerait la classe dans sa propre langue

`lib/tap-target-rest.mjs` **dérive** l'inventaire du contenu : une ligne qui
compare une géométrie relevée au plancher de 44 doit vivre dans un fichier qui
attend le repos, ou porter une raison écrite. Un garde NOUVEAU n'apparaîtrait
dans aucune liste choisie à la main — et son silence aurait la forme d'une
autorisation (le reproche fait au premier remède de `gates-transverses.mjs`).

**Un détail du cliquet est lui-même une mesure du lot** : les commentaires sont
retirés AVANT le balayage, parce que mon premier relevé avait blanchi
`check-phone-frame` — sa déclaration cite `auRepos` en prose. Une prose n'attend
rien, et c'est sous témoin.

La seconde moitié n'est pas soldée et le cliquet le dit : **treize fichiers**
interrogent encore `getAnimations()` pour leur compte. Toutes ne sont pas la loi
du repos (attendre qu'un écran ait fini de permuter est une autre question), les
démêler demande treize lectures et treize navigateurs, donc c'est **#24736**. Le
plafond interdit la quatorzième.

### Le gate qui m'a attrapé

Trois délais fixes répondaient au critère « posé pour laisser l'animation
finir », dont un nommé `settled`. Mesuré : `check-feed-disc` passe de **220
invariants verts à ROUGE** — `[data-feed-card]` n'apparaît plus de tout le budget
de 30 s — pour cette seule ligne, les deux autres remplacements restant verts.

> **Un délai qui tient deux promesses n'en déclare aucune.** La pause de 260 ms
> couvrait la fin d'une animation ET l'arrivée d'une vue ; `auRepos` répond
> exactement à la première et rend la main immédiatement quand rien n'anime. On
> AJOUTE la mise au repos avant de remplacer un délai, et on ne le retire que
> si l'on peut dire ce qu'il attendait d'autre. Leçon :
> `tasks/lessons/2026-12-19-un-delai-fixe-n-attend-pas-toujours-une-animation.md`.

Ce qui a tranché « mon lot » contre « l'arbre » : le rejeu de la version de `dev`
du **même fichier**, en une commande.

**Et la CI m'a attrapé une SECONDE fois, sur la même erreur, après que la leçon
était écrite.** `check-join-first-screen` est vert en local (54 invariants) et
rouge en CI — *« l'action primaire fait au moins 44 px (obtenu 43) »* — pour le
même remplacement de délai. La leçon avait une moitié manquante, que seule la CI
pouvait dire : **une machine de CI est plus lente que nos conteneurs**, donc un
délai suffisant ici peut être court là-bas. Un remplacement de délai vérifié en
local n'est pas vérifié.

### Ce que le verdict a rendu, et à qui chaque rouge appartient

`PR_CI_GEL` étant à `true`, aucun événement `pull_request` ne produit de verdict
dans ce dépôt depuis le 2026-12-18 21:26 — **tous les runs de PR sont `skipped`**,
« Verdict CI » compris, et `pr-verte.mjs` rend donc `3` sur chacune. Le verdict de
ce lot vient d'un `workflow_dispatch` (run 50425149112), qui n'est pas un
`pull_request` et démarre.

| rouge | à qui |
|---|---|
| `check-join-first-screen` (tranche 3) | **à ce lot** — corrigé par `be90d56ca` |
| `Qualité TS` : `call_engine 16.19 > 16`, `call_overlay 21.03 > 21` | **hérité** — ce lot ne touche aucun fichier hors `apps/web/scripts/` et `tasks/`, et la mesure locale rend les mêmes deux dépassements sur l'arbre fusionné ⇒ **#24755** |
| tranches 1 et 3 : *« l'appel se connecte au pair »* rompu | **hérité** — les cinq gardes d'appel sont verts en local (182, 408, 132, 20, 231) ⇒ **#24759** |
| tranche 4 : longues images, frappe, recalculs de style | **hérité** — aucun code d'application dans ce lot |

**Cette PR ne peut donc pas rendre un vert complet avant #24755 et #24759.** Elle
reste ouverte ; je ne fusionne pas sur un verdict partiel, le soir même où
j'écris la leçon de ce que coûte une fusion sans verdict.

### Preuve

| mesure | résultat |
|---|---|
| `bun test scripts/lib/reach-at-rest.test.ts` | **38 verts** (était 29 ; 9 témoins ajoutés) |
| mutation « la tolérance de l'infini retirée » | **2 rouges** |
| mutation « une transition CSS écartée » (la variante fautive) | **1 rouge** |
| `bun test scripts/lib/tap-target-rest.test.ts` | **9 verts** |
| mutation « une attente retirée d'un garde converti » | **1 rouge**, qui NOMME `check-post-comments.mjs:395,418,474,509,792` |
| mutation « une quatorzième copie locale de la loi » | **1 rouge**, qui NOMME le fichier |
| `bun run type-check` (`apps/web`) | **VERT** |
| gardes rejoués dans un navigateur RÉEL | voir ci-dessous |

**Les témoins de rang.** Deux des trois témoins de pulsation passaient d'abord
pour une raison qui n'était pas la leur : leur cible était `null`, donc hors
portée, donc au repos de toute façon. La mutation n'en tuait qu'un. Réécrits avec
une cible DANS la portée, ils tombent tous les deux — c'est la leçon 261 (un
témoin de rang s'écrit sur un rang où les deux règles ne rendent pas le même
verdict) appliquée à une portée plutôt qu'à un rang.

### Dimensions

**5** (facilité d'accès — la loi des 44 pt cesse d'être mesurée pendant que la
cible bouge), **11** (maintenabilité — une loi qui avait sept écritures n'en avait
aucune), **2** (performance des gardes — une pulsation ne coûte plus 3 s par
mesure), **13** (complétude — 28 fichiers sur 28 sont conformes ou déclarés).

### Ce qui reste

- **#24736** — les treize interrogations locales de `getAnimations()` restantes,
  à démêler une par une (mise au repos, attente de permutation, assertion sur une
  animation précise).
- **#24737** — `dev` n'a aucun contrôle de statut requis ; deux lots ont fusionné
  cette nuit sans le verdict du workflow qu'ils réparaient. Décision de dépôt.
- `lib/access-column` garde son attente de stabilité (plus forte) et cesse de
  tenir une pulsation pour un mouvement ; les autres attentes de STABILITÉ du
  dépôt n'ont pas été relues sous cet angle.
