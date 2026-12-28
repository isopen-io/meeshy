# Les gestes d'un média tiennent dans une seule table (#25206)

**Contexte.** Le menu d'un message, celui d'une pièce, le rail et le ⋯ des pleins écrans et la carte d'un post tenaient chacun leur liste, leur ordre et leurs mots. « Enregistrer » s'écrivait « Sichern » ici et « Speichern » là en allemand, « Partager » se trouvait à trois endroits, et une action ajoutée à une surface manquait aux autres.

**Décision.**
- **`MediaPieceAction` (`:core:model`) est la liste, son ordre compris**, miroir d'iOS (`MediaPieceActionLaw`). Chaque surface dit ce que la loi de sortie lui permet (`MediaPieceOffers`) ; la loi range et retire tout d'un média protégé.
- **Le mot et l'icône vivent une fois**, dans `:sdk-ui` (`MediaPieceAction.labelRes`, `.icon`). Un écran qui nomme un geste de média les lit là.
- **Envoyer, c'est dans Meeshy ; Partager, c'est au-dehors** (décision du porteur). « Partager » n'est plus une entrée de premier niveau : il est en tête de la feuille d'envoi, et emporte le fichier avec sa légende. Le ⋯ d'un plein écran ne le garde que là où aucune feuille d'envoi ne s'ouvre.
- **Un message qui ne peut que sortir** (texte chiffré ouvert ici, envoi en échec) ouvre la même feuille, sans destinataires ni bouton d'envoi.

**Écarté.** Renommer « Transférer » en « Envoyer » dans une conversation : #25759, plus récente, réserve « Envoyer » aux publications.

**Preuve.** `MediaPieceActionLawTest`, `MediaSurfacesTest`, `MessageMenuEntriesTest` (`:core:model`) ; `MediaPieceRailTest` (`:sdk-ui`) ; `MediaActionWordsTest`, `SendSheetShareOutTest`, `ShareSheetShareOutTest`, `ChatForwardControllerTest` (`:feature:chat`) ; `PostActionMenuTest` (`:feature:feed`).
