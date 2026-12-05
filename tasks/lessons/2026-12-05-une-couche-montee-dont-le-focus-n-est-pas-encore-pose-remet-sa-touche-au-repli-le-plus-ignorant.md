## Une couche montée dont le focus n'est pas encore posé remet sa touche au repli le plus IGNORANT (2026-12-05, #6319)

**Date** : 2026-12-05 · **Lot** : #21834 (cycle 234) · **Trouvé par** : un rouge
de `dev` sur `check-list-actions.mjs` (tranche 3), run 47503837918.

### Le symptôme, et ce qu'il avait d'incompréhensible

```
· Échap dans « Plus d’options » ramène au menu sans le fermer (null)
```

`null` : plus aucun menu. Deux faits rendaient le défaut illisible :

1. **La FLÈCHE sortait correctement du même sous-menu.** Le témoin voisin le
   prouvait, vert, trois lignes plus haut. Même handler, même état, même
   `leave()` — une touche marchait, l'autre non.
2. **Le code d'Échap était juste, et testé.** `onMenuKeyDown` lit
   `submenu !== null`, appelle `leave()`, `stopPropagation()`. Un témoin
   `bun test` qui dispatche Échap sur le `[role="menu"]` passe. Il passait
   avant le correctif.

### Ce qui se passait

```
ArrowRight → les entrées du panneau sont REMPLACÉES
           → le bouton focalisé est DÉMONTÉ
           → activeElement retombe sur BODY
           → focusAt() avait différé le focus d'un requestAnimationFrame
           → pendant UNE IMAGE : couche montée, focus NULLE PART
Échap      → sa cible est BODY, pas le menu
           → le onKeyDown du menu n'est JAMAIS consulté
           → seul l'écouteur du DOCUMENT le voit
           → il ignore les sous-menus : il ferme TOUT
```

Mesuré au navigateur sur le `dist`, focus instrumenté à chaque étape — la
même séquence avec 150 ms d'attente avant Échap est VERTE. C'est pourquoi le
banc local passait et la CI rougissait : une image arrive en 14 ms chez nous,
avant l'aller-retour du témoin.

### La leçon

> **Une couche modale a des sorties de REPLI — un écouteur au document, un
> clic hors d'elle — et ces replis sont, par construction, les moins informés
> de son état interne. Tant qu'il existe une fenêtre où le focus n'est pas
> DANS la couche, c'est le repli le plus IGNORANT qui décide.**

D'où la question à poser à toute couche à niveaux (menu → sous-menu, feuille →
feuille, dialogue → dialogue) : **« existe-t-il une image où cette couche est
montée et le focus n'est pas dedans ? »** Si oui, chaque touche qui a un
jumeau au document peut y atterrir, et le jumeau ne connaît pas le niveau.

Deux corollaires, et ils se tiennent :

- **Un `requestAnimationFrame` pour poser un focus n'est pas un détail de
  confort : il OUVRE cette fenêtre.** Le correctif est un ORDRE — poser le
  focus dans un effet de mise en page, au commit — « jamais un délai de
  grâce ». Cette phrase était déjà écrite, mot pour mot, douze lignes au-dessus
  de l'écouteur coupable (`roving-menu.ts`, leçon de #6319) — tirée pour le
  MONTAGE de la couche, jamais appliquée à l'ÉCHANGE du sous-menu. **Une leçon
  rangée dans le fichier du défaut ne couvre que le cas qui l'a produite ; sa
  FORME, elle, se rejoue un cran plus bas.**
- **Une loi écrite à DEUX endroits ne diverge pas par négligence : elle
  diverge parce que les deux sites n'ont pas la même CONNAISSANCE.**
  `onMenuKeyDown` sait qu'un sous-menu est ouvert ; le repli au document ne
  peut pas le savoir. Le correctif n'est pas de recopier la condition dans le
  repli — c'est de lui faire DEMANDER (`onEscape?: () => boolean`), pour qu'il
  n'y ait qu'un site de décision.

### Ce que le témoin devait dispatcher, et pourquoi c'est le cœur

Le témoin qui attrape ce défaut ne dispatche **pas** sur le menu : il
dispatche sur `document.body`, après avoir retiré le focus. C'est la seule
façon d'interroger la loi du REPLI — et la flèche, qui n'a pas de jumeau au
document, ne pouvait pas la poser.

> **Un témoin qui dispatche sur l'élément « correct » teste le chemin
> heureux.** La question n'est pas « la touche est-elle bien traitée ? » mais
> **« par QUI est-elle traitée quand elle n'arrive pas là où je crois ? »** —
> et la réponse se mesure en changeant la CIBLE de l'événement, pas sa valeur.

### Comment vérifier que la population est bien d'un seul site

Avant de conclure que le défaut est local, les consommateurs ont été comptés —
17 hôtes de `useRovingMenu`, dont **trois** traitent Échap eux-mêmes et **un
seul** a des sous-menus. Le défaut demande les DEUX, donc il n'existe qu'à un
site. Un `onEscape` absent rend exactement le comportement d'avant, donc les
seize autres ne bougent pas.
