## 2026-12-23 : Les pièces chiffrées de l'expéditeur vivent au coffre, se renvoient, et partent sans leur lieu

**Date** : 2026-12-23. **Issues** : #10789, #12952. **Origine** : audit adversarial du lot.

**Décision**

- **La ligne ne porte jamais le clair d'un message `e2ee`.** `EndToEndDiskPlaintextLaw` scelle aussi
  `attachmentsJson`, par l'encodage de `MessageRecord` comme par les `UPDATE` bruts (`updateServerAckedFields`,
  `updateAttachmentsJson`), et la facette de liste. Une seule exception : tant que le serveur n'a rien acquitté et que
  la pièce n'est pas scellée, la ligne garde l'adresse de MON fichier local, que la bulle et le renvoi relisent.
- **La légende se range au coffre AVANT la ligne**, qui porte `[Encrypted]` et `encryptionMode = e2ee`. La bulle se
  lit au même endroit à la pose, à l'accusé et à l'écho.
- **Les fichiers d'un envoi en attente** (pièces, affiche vidéo) vivent dans le dossier du coffre (`pending-*`,
  `completeUnlessOpen`, hors sauvegarde, vidé à la fermeture de session), pas sous `tmp`. Un groupe parti les efface ;
  un échec oublié les perd après sept jours.
- **« Réessayer » renvoie sous le même identifiant client** : les blobs déjà téléversés d'abord, puis, si la
  passerelle ne les reconnaît plus (`E2EE_ATTACHMENT_INVALID`), les fichiers gardés, chiffrés de nouveau sous une clé
  neuve. La protection (vue unique, éphémère, flou) est celle de la bulle.
- **Le lieu de la prise est retiré sur l'appareil, avant le chiffrement**, sur une copie : la passerelle ne peut rien
  retirer d'un blob. Image : `OutgoingImageLocationRemoval`, sous le même réglage que le clair. Vidéo ISO (MP4,
  QuickTime) : nouveau conteneur, sans réencodage, avec les seules pistes image et son. Un retrait impossible arrête l'envoi.

**Dégradation assumée chez un appareil déjà livré** : il lit le texte de repli (« Pièce jointe chiffrée : ouvrez-la
dans l'application Meeshy à jour. »), et montre à côté le blob servi comme un fichier sans nom qu'il ne sait pas
ouvrir. Rien ne se perd : l'application mise à jour relit la pièce. Le corriger demanderait que la passerelle cache la
pièce à un client qui ne s'annonce pas, donc un champ de plus sur le fil : à trancher à part.

**Limites**

- Un conteneur vidéo qu'iOS n'ouvre pas (WebM, Matroska) part tel quel, métadonnées comprises.
- Les métadonnées d'un document (PDF, bureautique) et d'un fichier audio importé ne sont pas retirées.
- La vidéo perd aussi ses pistes de sous-titres et de métadonnées temporelles.

**Reste requis** : revue cryptographique externe (#3710). Un audit interne ne la remplace pas.
