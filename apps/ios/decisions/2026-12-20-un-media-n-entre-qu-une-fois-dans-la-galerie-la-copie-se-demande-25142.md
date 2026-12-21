## 2026-12-20 : Un média n'entre qu'une fois dans la galerie — « déjà dans votre téléphone » se dit par une feuille, et la copie se demande (#25142)

**Statut** : adoptée (non compilée hors CI) · **Issue** : #25142 · **Jumelle Android** : #25143

### Contexte

Le dédoublonnage de #10370 était terminal : un toast « Déjà dans la photothèque »,
aucun moyen d'obtenir une copie. Le fichier renvoyé par le serveur pour un média
que j'ai envoyé est recompressé, donc son empreinte ne retrouve pas l'asset
d'origine. L'enregistrement automatique n'avait qu'un interrupteur.

### Décision

- **Une loi pure, `GallerySaveLaw.decide(intent:presence:)`** : `automatic` /
  `explicit` / `explicitCopy` × `absent` / `inPhone` rend `write`, `skip`,
  `signalAlreadyInPhone` ou `writeCopy`. `writeCopy` n'existe que pour
  `explicitCopy` sur un média présent : c'est la seule voie vers un doublon.
- **La feuille `AlreadyInPhoneSheet`** (vignette, « Déjà dans votre téléphone »,
  « Voir dans Photos », « Enregistrer une copie ») remplace le toast. Elle est
  posée par `AlreadyInPhoneFlowModifier`, dans `mediaSaveFlow`.
- **Une copie part sous une empreinte à elle** (`GallerySaveLaw.copySignature`),
  sans alias : le dédoublonneur du SDK reste l'unique site d'écriture et n'a pas
  de porte dérobée ; l'alias de la pièce continue de désigner le premier asset.
- **Mon propre média** : `SentMediaOriginLedger` relie l'identifiant serveur de la
  pièce au `PHAsset` dont elle vient. Asset présent ou invérifiable (accès « ajout
  seul ») ⇒ « déjà dans votre téléphone » ; absent ⇒ le lien s'oublie et
  l'enregistrement repart.
- **L'automatique reste coupé par défaut et se règle par type** (décision porteur
  du 2026-12-20). `privacy.saveMediaToGallery` reste la préférence serveur et vaut
  « au moins un type » ; le détail photo / vidéo est local à l'appareil
  (`GalleryAutoSaveChoice`), faute de champ au contrat.

### Conséquences

- Le détail par type ne suit pas l'utilisateur d'un appareil à l'autre tant que le
  contrat `privacy` ne porte pas deux champs.
- « Voir dans Photos » ouvre l'app Photos, pas l'asset : iOS n'offre pas de lien
  public vers un asset.
- Les visionneuses du SDK qui enregistrent elles-mêmes gardent leur toast.
