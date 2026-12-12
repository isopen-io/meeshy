# Cycle 249 — `dev` était rouge sur deux causes, et aucune n'était dans le produit (#23474, #23475)

**Date** : 2026-12-12 · **Branche** : `claude/exciting-planck-vlzxx9` · **PR** : #23476 ·
**`dev` contenue** : `6e4c08260` · **Issues** : #23474, #23475 (livrées), #23477 (ouverte) ·
**Milestone** : #282 · **Instruit par** : cycle 247 (deux témoins instables rendaient `dev`
rouge), cycle 248 (une loi interrogée après le geste qui la détruit), leçon 261
(l'énumération et sa seconde affirmation), #21126 (la boucle de reprise d'apt), #21431
(le DOM global est un singleton de processus)

## Comment ce cycle a choisi ses lots

`node scripts/ci/dev-verte.mjs` : **ROUGE**, verdict `failure` du 2026-12-12T00:31:44Z
(sha `618edfbb`, run 48906417174), trois jobs rouges dont deux causes et un agrégat.

| job | ce qui tombait |
|---|---|
| `Tests · gateway · tranche 3/3` | **aucun témoin joué** — mort à l'étape d'installation système |
| `Tests · web` | 40 470 verts, **1 rouge** — `LensRow > « Supprimer » … sans action de drapeau` |

Aucune des deux n'avait d'issue. Les deux sont LIBRES (`lot-libre.mjs`, par issue et par
chemins). Un `dev` rouge dont les deux causes sont extérieures au produit est le lot le
plus rentable du dépôt : il débloque toutes les fusions, et il ne dispute aucun fichier.

Le squelette du site unique a été poussé avant la première ligne de logique.

## Lot 1 — un dépôt tiers de l'image du runner décidait si nos tests tournent (#23474)

Les vingt-trois listes Ubuntu étaient toutes `Hit`/`Get`. Ce qui tombait :

```
Err:6 https://packages.microsoft.com/ubuntu/24.04/prod noble InRelease
  403  Forbidden [IP: 13.107.246.40 443]
```

`packages.microsoft.com` est une source que l'image du runner GitHub embarque et dont la
passerelle n'installe rien. Son 403 fait sortir `apt-get update` en 1 ; la boucle de
reprise de #21126 — écrite pour un miroir qui CALE — rejoue trois fois le même refus
PERMANENT.

Le chemin complet est dans
`tasks/lessons/2026-12-12-une-boucle-de-reprise-ne-soigne-qu-une-panne-transitoire.md`.
En une phrase : **le code de sortie de `apt-get update` n'était pas le contrat de
l'étape.** Le contrat est « les cinq binaires sont là », et il était déjà prouvé douze
lignes plus bas. Un moyen qui vote fait du bruit avec la voix d'un verdict.

Trois choses que ce lot a apprises en se faisant :

- **La correction évidente était une énumération.** `rm …/microsoft*.list` marchait
  aujourd'hui et ouvrait une liste « des dépôts qui peuvent tomber » à tenir à jour par
  personne. Le site unique ne nomme aucun dépôt.
- **Un site unique hérite du contrat de ses appelants, il ne leur impose pas celui du
  premier qu'il a servi.** La première version imposait `--no-install-recommends` à tous,
  parce que c'est ce que faisaient les deux étapes qui saignaient — les quatre étapes
  traducteur ne le demandaient pas, et l'aurait changé en silence ce qu'elles installent.
  Les options restent de tête.
- **Un site unique sans appelant est vert, présent et inutile.** D'où le septième témoin,
  un cliquet : aucun workflow n'appelle plus `apt-get` en direct — 12 appels avant, 0
  après.

Preuve : `scripts/__tests__/apt-install.test.mjs`, sept témoins qui jouent le script POUR
DE VRAI derrière un `sudo`/`apt-get`/`dpkg`/`sleep` de sonde. **Deux sont rouges sur la
sémantique d'avant**, remise pour le vérifier — c'est ce qui prouve qu'ils discriminent.

## Lot 2 — un témoin cherchait un libellé français sans épingler la langue (#23475)

`lens-row-departure.test.tsx:75` lisait `undefined` là où il attendait `'true'`. Le témoin
passe SEUL ; il ne tombe que dans la suite complète. Il cherche son entrée par son libellé
FRANÇAIS, rendu par `translate(currentInterfaceLanguage(), …)` qui lit
`document.documentElement.lang` — un attribut du DOM global happy-dom, singleton de
PROCESSUS, qu'une vingtaine de fichiers du web posent à `en`, `de`, `ar`, `es`.

Reproduit à l'identique en deux lignes dans son seul `beforeAll`. Et le rouge ne disait
pas sa cause : `undefined?.dataset` se lit comme un composant qui aurait oublié son
`data-destructive`.

> `CLAUDE.md` racine, § « Avant de proposer une PR », point 3 l'écrit déjà — « un test ne
> dépend ni de la langue ni du système du poste ». La règle était écrite, gardée par
> rien, et avait un contrevenant dans `dev`.

Trois changements, chacun pour une raison distincte : la langue se pose dans le CORPS (un
`beforeAll` ne suffit pas, le travail asynchrone d'un voisin pouvant atterrir après lui) ;
la requête se borne au panneau que ce bouton vient d'ouvrir (`document.body` entier porte
ce que les voisins y ont laissé) ; l'existence de l'entrée est jugée AVANT son
`data-destructive` (sans quoi une entrée absente et une entrée non destructive rendent le
même `undefined`).

## Ce que la mesure a empêché d'écrire — et c'est la leçon du cycle

La correction systémique tenait en **une ligne** : que `releaseHappyDomIfRegistered()`
restaure la langue par défaut. Elle ne peut pas casser le fichier qui la rend. Elle
protégeait toute la famille d'un coup.

Trois mesures ont été faites avant de l'écrire :

| mesure | résultat |
|---|---|
| témoins dépendant de la langue ambiante | **≥ 203, dans 70 fichiers** (sonde : `lang = 'en'` imposé, suite arrêtée avant la fin) |
| fichiers qui la laissent sale | **4** |
| fichiers qui la posent dans un HOOK et la relisent dans leurs corps | **7** |

La troisième a tué la ligne : deux fichiers qui se CHEVAUCHENT (#21431 a mesuré que ça
arrive — c'est la raison d'être du compteur `claims`), et le `release` du premier remet
`fr` sous les pieds du second, en plein milieu de ses témoins. On aurait échangé une
instabilité contre une autre, de la même classe, et plus difficile à lire.

> **Une correction systémique a deux bilans, et on n'en regarde spontanément qu'un.**
> Celui qu'on voit est ce qu'elle rend à la surface qui saigne ; celui qu'on ne voit pas
> est ce qu'elle PREND aux surfaces qui ne demandaient rien — et elles sont, par
> construction, hors du champ où l'on cherche.

Détail : `tasks/lessons/2026-12-12-une-correction-systemique-se-mesure-sur-ce-qu-elle-prend-aux-voisins.md`.
Les trois mesures sont portées par #23477, avec les deux formes possibles du cliquet et
leur coût — plutôt qu'un correctif qui porterait une hypothèse.

## Ce qui est mûr, ce qui reste

| dimension | état |
|---|---|
| 1 Sécurité | mûre — aucune source apt ajoutée, aucune signature ignorée (`--allow-unauthenticated` nulle part) ; un paquet non signé reste refusé par le seul verdict restant |
| 11 Maintenabilité | mûre — six variantes d'étape deviennent un site unique, gardé par un cliquet |
| 13 Complétude | **partielle** — la famille de #23477 (≥ 203 témoins) reste exposée, mesurée et non gardée |

**Ce que le miroir Kotlin n'a pas reçu** : rien. Aucune des deux causes ne touche un
produit ; `android.yml` n'a pas d'étape apt (vérifié : 0 appel à `apt-get` hors `ci.yml`).

## Note sur la preuve

La CI de PR est **gelée par configuration** (`vars.PR_CI_GEL` / `vars.CI_DEV_SEUL` —
tous les jobs du run de PR #23476 rendent `skipped`, comme pour les PR #23420, #23446 et
#23471 fusionnées cette nuit ; le sujet est #23473). Les gates de ce lot sont donc prouvés
LOCALEMENT, et le verdict du lot 1 — celui qui porte sur `ci.yml` lui-même — ne peut
venir que du run de POUSSÉE sur `dev`. Il est surveillé après la fusion, et c'est dit tel
quel plutôt que présenté comme un vert de PR.
