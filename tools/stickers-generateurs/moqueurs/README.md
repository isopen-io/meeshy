# Stickers moqueurs, extrêmes, brûlants et glacés (lot du 2026-12-08)

Demande de Jcnm du 2026-12-08, 16:08 UTC : des stickers où l'on se fend la poire, où l'on se moque et dérange, où l'on humilie, dénonce, rejette, délaisse. Plusieurs centaines, avec le moteur déjà construit, en mode lisse net et en mode fait main, plus des looks laser, forte chaleur 🥵, froid ❄️ et bonhomme de neige ⛄️.

**523 stickers animés** : 225 en mode net, 253 fait main, 45 illustrés.

## Familles

| famille | nombre |
|---|---|
| Mort de rire | 86 |
| Se moquer | 97 |
| Déranger | 55 |
| Dénoncer | 61 |
| Rejeter | 60 |
| Délaisser | 55 |
| Forte chaleur | 37 |
| Grand froid | 41 |
| Laser | 27 |
| Bonhomme de neige | 4 (plus le bonhomme comme habillage, posé sur une centaine de textes) |

## Seize habillages, chacun accepte n'importe quel texte (`generateur/mskins.mjs`)

- Net : laser (balayage lumineux), laser qui tranche (le mot coupé en deux), forte chaleur (dégradé en fusion, vagues, sueur, coulures), glace (chapeau de neige, stalactites, flocons, frisson), bonhomme de neige (tient la pancarte, visage selon l'humeur), explosion BD, tampon, glitch fantôme.
- Fait main : tag à la bombe (coulures, couronne tracée), plume (paraphe), feutre entouré (cercle et flèche griffonnés), papier scotché, éclaboussure, main nerveuse (Rock Salt), flammes au pinceau, givre au crayon.

Les illustrés (`generateur/illus.mjs`) : visages mort de rire, langue tirée, trop chaud, gelé, yeux laser (chacun aussi au pinceau), animaux qui pleurent de rire, plus petit violon du monde, pop-corn, nez de clown, boule de neige, toc toc, pile de messages, moustique, réveil, viseur laser, projecteur, nez qui pousse, gyrophare, loupe, main stop, poubelle, sens interdit, porte claquée, fantôme qui part, virevoltant, grillon, toile d'attente, glace qui fond, bonhomme qui fond, thermomètre, soleil à lunettes, glaçon, flocon, cœur de glace, bonhomme qui dit coucou, chat laser.

## Sens

`catalog.json` : `{ version, count, viewBox, languages, cats, skins, stickers[] }`. Chaque sticker porte `id`, `cat`, `mood` (une des 29 humeurs du catalogue de l'application, aucune nouvelle), `mode` (`net` ou `main`), `skin`, `titles` et `kw` dans les sept langues (fr, en, es, pt, de, it, ar), `file`, `bytes`. Les mots-clés sont alignés par position d'une langue à l'autre, donc chaque mot-clé français a sa traduction : c'est la forme qu'attendent les fichiers `<langue>.json` du catalogue (mot-clé français → liste traduite). Les catégories sont nouvelles et ont leur libellé dans les sept langues.

## Format et contrôles

Un SVG autonome par sticker, `viewBox="0 0 240 240"`, style embarqué, classes préfixées, texte tracé, aucun filtre ni script (même format que `../animes/`). Moyenne 15 Ko, maximum 95 Ko.

Deux contrôles passent sur les 523 fichiers :
1. `../animes/test-cadre/env.cjs out/mq --pas 0.1 --duree 9.7 --marge 2` : aucun ne sort du cadre (12 illustrés ont été réduits à 88 % pour passer).
2. La garde du dépôt `apps/web/scripts/check-sticker-envelope.mjs`, lancée sur ce dossier par `generateur/repo-guard.mjs` (même code, racine lue dans `ROOT`) : « 523 stickers, aucune animation ne sort de son cadre ».

## Reconstruire

Copier `generateur/*` à côté des fichiers de `../nets/` et `../animes/generateur/` (draw, akit, animals, anim…), copier `../fait-main/kit.mjs` en `fkit.mjs`, polices dans `fonts/`, puis `node build-mq.mjs` (variable `PER` = habillages par texte, 4 par défaut). `kit.mjs` est celui de `../nets/` avec un correctif : Bangers fait planter `stringToGlyphs` d'opentype.js, on retombe sur `charToGlyph`.

Polices Google Fonts (OFL, Permanent Marker et Rock Salt sous Apache 2.0).

## Ce qui n'est pas fait

Rien dans le dépôt : en attente de la revue de Jcnm. La moquerie reste joueuse : pas d'insulte grave, rien qui vise une personne réelle ni un groupe.
