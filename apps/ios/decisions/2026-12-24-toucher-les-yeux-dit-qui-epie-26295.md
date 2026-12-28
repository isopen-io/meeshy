## 2026-12-24 : Toucher 👀 dit qui épie ; l'historique ne vit que le temps de la session (#26295)

**Statut** : adoptée · **Issues** : #26295, #26257

### Décision

- **Le journal est DÉRIVÉ de ce qui est montré.** `ConversationPeekJournal` (SDK,
  valeur immuable) compare les épieurs d'avant et d'après, moi exclu, à l'heure de
  l'appareil. Aucun autre site ne l'écrit, rien ne le persiste, rien ne l'envoie.
- **Une coupure n'est pas un départ.** `ConversationPeekersStore.noteLinkLost()`
  ferme les épiages en cours et garde le journal : la même personne réannoncée dans
  les 45 s reprend la même ligne. `clear()` efface tout, au départ du compte.
- **Un silence s'arrête à son échéance**, pas au réveil de l'app.
- **👀 est un bouton là où l'on ouvre** (en-tête, liste principale) et un simple
  signe là où l'on choisit. `ConversationPeekOverlay(onOpen:)` est facultatif, muet
  par défaut. Une ligne repose la cible au-dessus de sa couche de gestes, dans
  `SwipeableRow`, comme « Rejoindre ».
- **La modale se présente par UIKit**, comme « Notre cercle » ouvert depuis sa
  pastille : elle doit pouvoir passer par-dessus une conversation déjà présentée.

### Écarté

- Une feuille SwiftUI par surface : quatre états à porter, et rien sous une autre
  feuille.
- Un horodatage servi par la passerelle : le contrat n'en porte aucun, et l'issue
  n'en change aucun.
