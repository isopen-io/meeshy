## 2026-12-18 : L'en-tête « Chats » et « Feed » reste toujours visible — au défilement, c'est le rail de stories qui se réduit en bande sous la barre (#24573)

**Statut** : adoptée · **Issue** : #24573 · **Mécanisme SDK** : `packages/MeeshySDK/decisions/2026-12-18-l-en-tete-repliable-ne-cede-plus-son-titre-la-bande-a-sa-rangee-24573.md`

### Contexte

Directive porteur du 2026-12-18 : « la barre header où on lit Chats et Feeds avec
les boutons à droite doit toujours rester visible ! C'est la barre des stories
qui doit se réduire. »

Trois règles antérieures produisaient l'inverse sur la liste de conversations et
sur le fil (iPhone et iPad) :

| date | règle | effet au défilement |
|---|---|---|
| 2026-08-13 | la bande de stories prend la place du titre | « Chats » et « Feed » disparaissaient |
| 2026-08-14 | une vue en mouvement cache ses boutons d'action | les boutons de droite s'effaçaient |
| 2026-08-18 | la bande défile d'un bord à l'autre, derrière les boutons | la bande passait sous eux |

### Décision

- **Le titre et les boutons de ces en-têtes ne se cachent jamais.** Ils ne posent
  plus ni `.scrollMotionActive` ni `.hiddenWhileScrolling()`. La loi « en
  mouvement, pas de boutons » reste en vigueur ailleurs (l'en-tête d'une
  conversation).
- **Le grand rail (tuiles de 88 pt) part avec le contenu ; la bande compacte
  (anneaux de 36 pt, 48 pt de haut) se pose sous la barre.** Elle grandit et
  paraît en fondu entre 78 et 148 pt de défilement, d'un bord de l'écran à
  l'autre, sans rien recouvrir de la barre.
- **Liste de conversations : la ligne d'épinglage des sections descend sous la
  bande.** `stickyHeaderInset` vaut `CollapsibleHeaderMetrics.pinnedChromeHeight`
  (92). `contentTopPadding` devient négatif (64 − 92) : la liste remonte pour
  reposer sous l'en-tête déployé, comme avant.

### Conséquences

- Une fois défilé, le chrome épinglé fait 92 pt (44 de barre + 48 de bande),
  contre 60 quand la bande logeait dans la barre. C'est le prix d'un titre qui
  reste.
- Gardes retournées, jamais supprimées : `ScrollMotionGeneralizationTests`
  (ces trois en-têtes ne cachent rien), `PinnedStoryTrailComposeEntryGuardTests`
  (la bande passe par la rangée sous la barre), `StickySectionStructureTests`
  (la cote d'épinglage et le repos remonté), `FeedPostsMapSourceGuardTests`.
- Miroirs : Android et web appliquent la même règle sous la même issue.
- Non vérifié sur appareil depuis cette session (pas de compilateur Swift) : le
  rendu de la bande sur le verre qui s'estompe, et le repos de la liste sur
  iOS 16–17. À recetter au simulateur.
