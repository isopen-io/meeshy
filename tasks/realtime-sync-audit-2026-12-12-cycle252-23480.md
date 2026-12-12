# Cycle 252 — la suite des avis de capture repasse sous son budget (#23480)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-vlzxx9` ·
**`dev` contenue** : `0e7cf3591` · **Issue** : #23480 · **Milestone** : #282 ·
**Instruit par** : cycle 249 (#23474, #23475 — les deux premières causes de la nuit),
cycle 251 (#23459), #4531 (le cliquet de budget), #23402 / #23406 / #23409 (les lots qui
ont fait grossir le fichier), `services/gateway/CLAUDE.md` § « Un double PARTIEL d'un
module perd en silence tout ce que le module GAGNE »

## Comment ce cycle a choisi son lot

`node scripts/ci/dev-verte.mjs` : **ROUGE** pour la troisième fois de la nuit — verdict
`failure` du 2026-12-12T02:26:10Z (sha `6e4c0826`, run 48919150867), job
`Tests · gateway · tranche 2/3`. Cause NOUVELLE, distincte des deux du cycle 249 :

```
FAIL src/__tests__/gateway-test-file-size-budget.test.ts
  ● règle 1 — aucune suite hors budget qui ne soit déjà dans la dette héritée
  ● règle 3 — le cumul des lignes hors budget ne remonte pas
    + "services/messaging/__tests__/contentCaptureNotices.test.ts (1057 lignes)"
```

Les deux témoins qui tombent sont les deux SENS du cliquet. Reproduit localement sur
`origin/dev` avant la première ligne. `lot-libre.mjs` : LIBRE, par issue et par chemins.

## Le défaut, et personne ne l'a commis

Aucun lot n'a « fait grossir un fichier ». #9617 a posé ce qui s'annonce, #18830 combien
de captures, #23402 le budget d'une déclaration rejouée, #23406 les deux sens du jeton
horaire : chaque ajout était un `describe` de plus, chacun justifié, et le dernier a
franchi la borne.

> **Un budget de taille ne se franchit jamais par une décision.** Il se franchit par le
> N-ième ajout légitime, et le cliquet décide APRÈS — donc sa réparation tombe toujours
> sur un lot qui faisait autre chose. La tentation y est double, et les deux rendent le
> vert en une ligne : inscrire la suite à `DETTE_HERITEE`, ou monter le plafond.

Ni l'une ni l'autre : `CLAUDE.md` racine les interdit d'avance, et les deux constantes
sont **inchangées** par ce lot.

## Ce que l'arbre fusionné a changé au lot

Pendant le découpage, `dev` a reçu **#23409 — 298 lignes de plus dans le même fichier**,
portant la version de référence de 1 057 à **1 349**. Le découpage a été **rejoué depuis
zéro sur la version de `dev`**, trois `describe` de plus, en gardant sa version du
fichier comme la règle de fusion l'exige. Les chiffres cités ici sont ceux de l'arbre
fusionné, pas ceux du premier jet.

## Le découpage, et ce que « par responsabilité » coûte

Seize `describe`, 334 lignes de préambule — un double Prisma qui HONORE ses filtres
(conversation, identifiants, `isActive`, `bannedAt`, ligne d'accusés de CE participant),
les identifiants, les fabriques. Couper « par tranche » aurait recopié ce préambule, et
c'est exactement le défaut que `services/gateway/CLAUDE.md` documente sur quatre
exemplaires mesurés — dont un qui a tenu une propriété de sécurité non gardée.

| fichier | lignes | ce qu'il porte |
|---|---|---|
| `support/contentCaptureWorld.ts` | 362 | le monde partagé, **un seul exemplaire** |
| `contentCaptureNotices.test.ts` | 410 | ce qui s'annonce, et à qui |
| `contentCaptureNoticesBudget.test.ts` | 685 | ce que ça COÛTE |

**Un détail qui n'en est pas un** : le préambule déclarait un `afterEach` détruisant les
limiteurs. Un hook Jest est **par FICHIER** — déclaré dans un module importé, il ne
s'appliquerait à aucun lecteur, et les intervalles de `SocketRateLimiter` fuiraient
d'une suite à l'autre. Il est devenu `releaseLimiters()`, que chaque moitié branche.

## La mesure qui valide un découpage

Ni le vert, ni le compte de lignes : **le nombre de témoins.**

| | suites | témoins |
|---|---|---|
| `dev` (`git stash`, même commande) | 1 | **77** |
| après le découpage | 2 | **77** |

Un découpage qui en perd un seul a troqué un rouge de budget contre un trou de
couverture — et le trou ne se voit pas, les deux fichiers étant verts.

## Preuve

| gate | résultat |
|---|---|
| `jest gateway-test-file-size-budget` | **6 pass, 0 fail** (ROUGE sur `dev` : 2 fail) |
| les deux suites découpées | **77 pass, 0 fail** |
| `jest src/services/messaging/__tests__` | **51 suites, 708 pass** |
| `npx tsc --noEmit -p services/gateway/tsconfig.json` | aucune erreur |
| voie de parité passerelle (129 suites) | 126 vertes ; **3 rouges = les suites `heif-convert`** documentées comme absentes du conteneur (vérifié : `heif-convert`, `avifenc`, `jpegtran` ABSENTS) |
| `DETTE_HERITEE` / `CUMUL_HERITE` | **inchangés** |

`testMatch` du gateway ne prend que `*.test.ts` : le module de support n'est pas pris
pour une suite vide (vérifié — 51 suites, pas 52).

## Ce qui est mûr, ce qui reste

| dimension | état |
|---|---|
| 11 Maintenabilité | **mûre** — trois fichiers sous budget, un seul monde partagé |
| 13 Complétude | **mûre** — aucun témoin perdu, mesuré des deux côtés |

**Ce que le miroir Kotlin n'a pas reçu** : rien — le lot ne touche que des témoins de la
passerelle.
