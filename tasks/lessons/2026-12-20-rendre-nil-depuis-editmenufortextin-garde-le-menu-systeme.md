## Rendre `nil` depuis `editMenuForTextIn` GARDE le menu système — on enrichit le menu d'une vue de texte, on ne le remplace pas

**Date** : 2026-12-20 · **Lot** : #25078 (régression de #25037) · **Symptôme** : le champ du composer se figeait après « Rechercher » sur un mot sélectionné.

### Ce qui s'est passé

Pour ouvrir le menu de sélection SOUS la sélection, le relais rendait `nil` depuis
`textView(_:editMenuForTextIn:suggestedActions:)` en croyant retirer le menu du
système, puis présentait un menu « identique » par sa propre `UIEditMenuInteraction`.
`nil` EST le menu standard (WWDC22, *Adopt desktop-class editing interactions*) :
deux menus coexistaient sur la même sélection, et les commandes privées du système
(Rechercher, Traduire, Partager) partaient d'une interaction qui n'était pas la leur.

### La règle

- Le menu d'une vue de texte s'ENRICHIT par ce crochet (on rend `suggestedActions` + ses entrées), il ne se remplace pas.
- Son côté (au-dessus / en dessous) n'a aucune API publique : c'est le système qui le choisit selon la place. Ce qu'il recouvre se déplace, pas le menu.
- Un `suggestedAction` du système ne se rejoue jamais depuis une autre interaction que la sienne.
- Une hypothèse sur une API de présentation se vérifie dans la documentation AVANT d'être écrite en doc-comment : celle-ci affirmait l'inverse de la doc.
