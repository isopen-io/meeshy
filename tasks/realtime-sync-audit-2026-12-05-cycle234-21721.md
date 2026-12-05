# Cycle 234 — la seconde moitié de la fuite : les globals, et le cliquet qui les borne (#21721)

**Date** : 2026-12-05 · **Branche** : `claude/exciting-planck-gyg0fl`

## Les deux choses que le cycle 233 a laissées, et ce qu'elles ont rendu

### 1. Le verdict planifié d'#21661 n'a PAS rendu de run — et cette fois c'est un constat

Le cycle 233 avait posé la condition exactement : « Ce qui serait un constat,
c'est l'absence de run au créneau SUIVANT (08:15) — et alors #21661 se rouvre. »

Mesuré à 08:48Z puis à 09:17Z, sur `ci.yml` :

```
gh api .../actions/workflows/ci.yml/runs?event=schedule → total_count = 0
```

**Les deux créneaux (06:15 et 08:15) sont passés sans qu'aucun run n'existe.**
Et les quatre conditions que l'on pourrait soupçonner sont toutes tenues :

| ce qui pourrait l'expliquer | mesuré |
|---|---|
| le cron n'est pas sur la branche par défaut | `default_branch = dev`, le cron est sur `dev` |
| le YAML ne le déclare pas où l'on croit | parsé : `on.schedule = [{cron: '15 */2 * * *'}]`, sous la clé `on` et non sous le booléen `true` |
| le workflow est désactivé | `state = active` |
| `concurrency` l'évince | le groupe du `schedule` est `ci-verdict-planifie`, distinct, et `cancel-in-progress` est faux sur `dev` — et un run évincé EXISTE, avec `conclusion: cancelled` ; ici il n'y a aucun objet de run |

**La mesure qui recadre tout** : 964 runs `schedule` existent dans le dépôt, et
le plus récent est du **2026-11-18**, dix-sept jours avant aujourd'hui.

### 2. Et la raison en est une découverte qui vaut plus que le lot : quatre veilles sont ÉTEINTES

Cinq workflows portent un cron sur `dev`. **Quatre sont `disabled_manually`** :

| workflow | ce qu'il veillait | état |
|---|---|---|
| `revision-drift-check.yml` | la révision servie contre sa branche | `disabled_manually` |
| `beta-marker-audit.yml` | les marqueurs bêta et le saut de CI sur `main` | `disabled_manually` |
| `translation-benchmark.yml` | le banc de traduction NLLB | `disabled_manually` |
| `pilotage-pages.yml` | l'avancement publié | `disabled_manually` |
| `ci.yml` | **le verdict planifié de `dev` (#21661)** | `active` |

Leurs derniers runs `schedule` sont tous du 2026-11-18 : ils ont été éteints ce
jour-là, et personne ne l'a su depuis. L'état d'un workflow ne vit PAS dans le
dépôt — il se pose par l'API ou l'interface, donc aucun `git log` ne le raconte
et aucune relecture de `.github/workflows/` ne le montre.

> **Une veille éteinte est VERTE.** C'est la leçon de #21126 (« le discriminant
> d'un saut n'est pas la disponibilité du binaire mais l'ENVIRONNEMENT »)
> rejouée un cran plus haut : là, une suite se sautait en silence ; ici, c'est
> le DÉCLENCHEUR entier qui est absent. Et le sens de lecture est le même —
> **un rouge pose une question, un vert n'en pose aucune.**
>
> Le corollaire opérationnel : `dev-verte.mjs` (cycle 232) sait dire si `dev` a
> un verdict ; **rien ne sait dire si les veilles tournent encore.** Les deux
> questions se ressemblent et n'ont pas le même substrat : la première se lit
> dans les runs, la seconde dans le `state` des workflows, qui n'est pas dans
> le dépôt.

Ce qui est consigné, pas tranché : **si l'extinction du 2026-11-18 est
délibérée, alors le cron ajouté par #21661 va contre une intention non écrite**,
et c'est une décision de porteur, pas de session. Issues ouvertes pour les deux
moitiés — voir plus bas.

## Le lot : #21721, la seconde moitié de la fuite d'#21658

#21718 a fermé les PROTOTYPES. Le même défaut vivait sur ce qui n'en est pas :
375 poses de globals dans 150 fichiers, dont la famille
`requestAnimationFrame` — **celle des 199 rouges d'#21658**.

### Ce cliquet n'a PAS d'oracle, et c'est une mesure qui l'autorise

Celui des prototypes doit mesurer l'appartenance : une chaîne de prototypes
fabrique une ombre invisible. **Un global n'a pas de chaîne qui compte.** Mesuré
sous `GlobalRegistrator.register()`, la seule façon dont un témoin du web obtient
un `window` :

```
window === globalThis : true     self === globalThis : true
matchMedia · fetch · requestAnimationFrame · cancelAnimationFrame → PROPRE, configurable
navigator · localStorage → accesseur SANS mutateur (une affectation LÈVE : bruyant)
```

Donc : la forme « ombre » ne se pose pas, les cas qui lèveraient sont bruyants,
et **ce qui reste silencieux c'est de ne pas rendre**. Le cliquet ne porte aucune
table qui pourrait se périmer, parce qu'il n'en a pas besoin — et c'est la
question qu'un cliquet transposé doit se poser avant de copier l'instrument de
son frère.

### Les quatre formes refusées

1. **NON-RENDU** — la pose n'a aucune contrepartie : ni `delete`, ni
   `Reflect.deleteProperty`, ni capture de descripteur, ni réaffectation d'un
   original sauvé, ni helper.
2. **ABSENCE-IGNORÉE** — `if (avant !== undefined) window.X = avant` sans `else`
   qui retire. **La garde ne rend rien dans le seul cas pour lequel elle a été
   écrite** : l'auteur l'a posée parce qu'il croyait l'absence possible, et c'est
   là que son code laisse le faux en place. La forme se juge sur ce que l'auteur
   a ÉCRIT, pas sur ce que la propriété vaut aujourd'hui — ce qui rend la règle
   indépendante de tout oracle.
3. **ACCESSEUR-SANS-MUTATEUR** — 195 rouges à elle seule en #21658.
4. **RENDRE-JETÉ** — le `rendre` du helper jeté ; l'appel se lit comme correct.

### Le cliquet compte des FUITES, pas des lignes

Trouvé par mutation, et c'est la correction de conception du cycle :
`absence-ignoree` se comptait par CLÉ et `non-rendu` par LIGNE. **Une pose de
plus sur une clé déjà signalée était donc invisible**, et le total que le plafond
gèle mélangeait deux unités. Une clé laissée posée fuit UNE fois et se répare
d'un seul `rendre` : c'est l'unité. Le compte passe de 212 à **128 fuites dans
89 fichiers**, et il veut enfin dire quelque chose.

`TOLERES` nomme les 89 fichiers — l'idiome des autres cliquets du dépôt, plus
fort qu'un plafond global : **un manquement neuf ne peut pas se cacher derrière
la réparation d'un autre.** La table refuse les DEUX sens de l'écart, sans quoi
la place libérée accueillerait en silence le lot suivant. `ZERO_ABSOLU` n'y a
aucune ligne, et ses six derniers sites sont réparés ici.

### Les deux défauts du cliquet trouvés en OUVRANT ce qu'il accusait

La méthode d'#21718, appliquée telle quelle, et elle a payé deux fois :

| fichier accusé | verdict rendu | la vérité |
|---|---|---|
| `scene-player-stall.test.tsx` | `non-rendu` ×2 | il REND, par `window.rAF` — **faux positif** |
| `ephemeral-combustion.test.tsx` | `non-rendu` ×2 | un seul `absence-ignoree` : l'original vit dans un CHAMP (`held.matchMedia ??= …`), pas dans un nom |

Le premier a forcé la mesure d'identité ci-dessus ; le second a fait lire les
trois opérateurs d'écriture (`=`, `??=`, `||=`) et les réceptacles qui ne sont
pas des noms. **Un faux positif sur un fichier juste coûte la créance du cliquet
entier**, et c'est la seule moitié de la vérification qui ne se mécanise pas.

### Un faux négatif de ma propre règle, trouvé avant de la figer

Première version : « une affectation dont la droite est un NOM est une
restauration ». Alors `const faux = () => {}; window.matchMedia = faux` passait
pour une restauration — **un faux négatif, et sur la famille même que le critère
de fin veut à zéro**. Une restauration écrit un nom SAUVÉ depuis cette MÊME clé,
ce qui se relève et ne se devine pas. La correction a rendu 52 manquements de
plus.

### `stubReducedMotion`, parce que six copies avaient le même défaut

Six fichiers écrivaient le même faux `matchMedia` et les six le « rendaient » de
la même façon fautive. Le faux est écrit une fois, plus complet que les six
copies (`onchange`, les deux paires d'écouteurs, `dispatchEvent`), et il accepte
une FONCTION — trois des six posaient leur faux dans un `beforeAll` et lisaient
ensuite une variable mutable.

## Preuve

| porte | résultat |
|---|---|
| `--self-test` | **32/32** |
| mutation : pose neuve en famille interdite | exit **1** |
| mutation : clé neuve au-delà du cliquet | exit **1** |
| mutation : fichier réparé (le cliquet doit descendre) | exit **1** |
| mutation : retour au vert | exit **0** |
| `bun test` (`apps/web`, suite entière) | **37 970 verts / 0 rouge**, 2 945 fichiers |
| `tsc --noEmit` | propre |
| `gate-ci-parity` | vert |

`tsc` a attrapé ce que `bun test` laissait passer : `it` n'est pas exporté par
les types de `bun:test` dans ce dépôt, alors que le runner l'accepte. Un témoin
vert sous le runner et faux sous le compilateur — la cinquième espèce du tableau
du `CLAUDE.md`, en petit.

## Ce que ce lot NE fait PAS

- **Les 128 fuites restantes ne sont pas réparées** : elles sont NOMMÉES et
  gelées. Les descendre est un travail de fichiers de témoins, pas de cliquet,
  et un diff de 89 fichiers achèterait peu pour ce qu'il coûte à relire. Issue
  de suite ouverte.
- **Le cliquet ne lit que `apps/web`**, pour la raison mesurée d'#21718 :
  c'est le seul projet du dépôt sous `bun test`, qui partage un processus.
  Jest et Vitest isolent par fichier. Le jour où un autre projet y passe, le
  cliquet doit le suivre.
- **La tranche 4 de Playwright reste rouge sur `dev`** (#21625, #21683) :
  héritée, et à 98 commits du verdict qui la juge.

## Suivis ouverts

- **#21661 rouvert** : le verdict planifié n'a rendu aucun run sur deux créneaux.
- **Les quatre veilles éteintes depuis le 2026-11-18** : issue ouverte ; et avec
  elle la question qu'une session ne tranche pas — l'extinction était-elle
  délibérée ?
- **Les 128 fuites de globals à descendre**, par famille (`IntersectionObserver`,
  `setTimeout`, `URL.createObjectURL`, `document.dir`).
- **#21625 point 2** et **#21683** (les 82 comparaisons de cible sans tolérance),
  hérités, intacts.
