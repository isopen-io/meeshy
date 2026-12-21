# Stickers animés par morceaux (lot du 2026-12-08)

62 stickers animés, dessinés pour parler aux jeunes, plus l'idée des « stickers à deux ».
Demande de Jcnm du 2026-12-08, 08:25 (Paris) : des stickers qui donnent envie, des animations qui ne sont jamais coupées,
des arcs-en-ciel animés, des étreintes entre animaux, des comptes à rebours, un point qui bouge sur une carte pour les trajets,
et une idée qui n'existe pas ailleurs.

Canvas : https://claude.ai/artifact/LyvycUMaFwa2sGvDiqYShS#page-v4

## Ce que contient le dossier

- `svg/<id>.svg` : un fichier autonome par sticker. `viewBox="0 0 240 240"`, style embarqué (`@keyframes` + classes préfixées par sticker),
  texte tracé (aucune police à charger), aucun filtre, aucun script. Les tracés répétés sont définis une fois dans `<defs>` et repris par `<use href>`.
- `catalog.json` : `{ version, count, viewBox, cats, stickers[] }`. Chaque sticker porte `id`, `title`, `cat`, `mood` (une des 29 humeurs du catalogue de l'application),
  `kw` (mots-clés français), `file`, `bytes`, et selon le cas :
  - `slots` : le sticker est un Instant, ces textes se remplacent par la vraie donnée (durée, lieu, ligne, heure) ;
  - `duo` : `{ key, role }` avec `role` = `a`, `b` ou `fusion` (voir plus bas).
- `generateur/` : les sources. `akit.mjs` (couches, texte tracé, images clés le long d'un tracé), `anim.mjs` (étreintes, arcs-en-ciel),
  `anim2.mjs` (comptes à rebours, trajets), `anim3.mjs` (parler jeune), `anim4.mjs` (duos), `build3.mjs` (écrit `out/anim/*.svg` et les catalogues),
  `boards3.py` (planches du canvas). Elles s'appuient sur `draw.mjs`, `animals.mjs`, `objects.mjs`, `kit.mjs` et les polices de `../nets/`.
  Pour reconstruire : copier ces fichiers dans `../nets/`, puis `node build3.mjs`.
- `test-cadre/` : le test d'enveloppe au pixel (voir plus bas).

## Familles

| famille | nombre | exemples |
|---|---|---|
| Étreintes | 7 | câlin, tu m'as manqué, on fait la paix, je suis là, câlin collectif, bisou, câlin à distance |
| Arcs-en-ciel | 5 | l'arc qui se trace, après la pluie, cœur arc-en-ciel, la grenouille sous l'arc, fais un vœu |
| Comptes à rebours | 7 | 3-2-1-GO, J-3, sablier, plus que 3 dodos, décollage, week-end dans…, minuteur |
| Trajets | 8 | carte avec point mobile, train, avion, métro, à pied, j'arrive, je suis là (épingle refaite), on se retrouve là |
| Parler jeune | 20 | aura, red flag, green flag, GG, JPP, la flemme, le seum, crush, ghosté, masterclass, ratio, wesh, c'est carré, POV, no cap, cheh, slay, dinguerie, en PLS, ça dit quoi |
| Stickers à deux | 15 | cinq duos : deux moitiés et leur fusion |

## Aucune animation ne sort du cadre

Chaque morceau qui bouge est une couche à part, avec son propre liseré blanc. Rien ne dépend d'un filtre ni d'une boîte de vue élargie :
le dessin au repos ET tout son mouvement tiennent dans 240 × 240.

Deux contrôles passent sur les 62 fichiers :

1. `test-cadre/env.cjs` (le mien, au pixel). Il pose chaque sticker dans une case plus grande que son cadre, fige les animations à
   173 instants (un toutes les 70 ms pendant 12 s), photographie, et refuse tout pixel visible hors du cadre.
   `node test-cadre/env.cjs svg --pas 0.07 --duree 12.1 --marge 2 --tout` : aucun ne sort, marge mini du lot 3 px.
2. La garde du dépôt, `apps/web/scripts/check-sticker-envelope.mjs` (branche `claude/project-thread-988xvu`, PR 22841), lancée sur ce dossier :
   « 62 stickers, aucune animation ne sort de son cadre ».

Une leçon pour la suite : une rotation appliquée à un groupe fait grossir sa boîte englobante même si le dessin reste dedans.
La garde du dépôt mesure les boîtes : le panneau de « No cap » a dû perdre sa rotation d'entrée pour passer.

## Stickers à deux

Une moitié en appelle une autre. Seule, elle reste un sticker normal, avec en pointillé la place de la moitié qui manque.
Quand l'autre personne répond avec la moitié complémentaire, les deux messages s'affichent comme une seule fusion animée.

- `duo.key` : `calin`, `tope`, `arc`, `coeur`, `lune`. `duo.role` : `a` (la moitié qui ouvre), `b` (celle qui complète), `fusion`.
- À la réception d'un rôle `a`, la moitié `b` du même `key` monte en tête des suggestions (et inversement).
- La légende de la fusion suit le Prisme : le fichier porte la légende française, les autres langues sont dans `generateur/anim4.mjs` (`CAPS`, fr/en/es/pt pour l'instant).
- Rétrocompatible : un client qui ne connaît pas les duos affiche deux stickers qui se répondent.

Ce qui n'est pas fait : aucune ligne de code dans l'application, pas de légendes en de/it/ar, et les fusions ne se rejouent pas encore au toucher.
