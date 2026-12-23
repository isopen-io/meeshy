## Android ouvre une pièce chiffrée de bout en bout en mémoire, et ne la laisse pas sortir de Meeshy (#13047)

**Date** : 2026-12-23

**Contexte** : les écrans Android (images, lecteurs média, moteur PDF, visionneuses de texte) lisent une ADRESSE. Leur
donner un fichier déchiffré écrirait le clair d'une conversation `e2ee` hors du coffre.

**Modèle de menace** : serveur compromis en lecture et actif (il altère, tronque, remplace un blob, ou en rattache un que
l'auteur n'a pas décrit), appareil volé verrouillé, autre application du téléphone. Hors modèle : appareil déverrouillé
compromis.

**Décision**

- **Le disque ne garde que le blob chiffré**, au cache, sous un nom qui est une empreinte de sa clé et de son condensat.
  La clé reste au coffre et, le temps du processus, en mémoire. Supprimer le clair d'un message retire la clé et le blob.
- **Le clair se lit par un fournisseur de contenu privé** (`EndToEndPieceProvider`, `exported=false`, aucune permission
  d'adresse) dont le descripteur déchiffre à la demande. Condensat puis HMAC sont vérifiés à CHAQUE ouverture ; un blob
  refusé quitte le disque et rien ne se rend.
- **Seules les pièces décrites par le contenu chiffré se montrent.** Un blob ou une pièce que la ligne servie rattache sans
  que l'auteur l'ait décrit ne se rend pas. Une pièce que l'appareil ne sait pas rouvrir rend le texte de repli, qui dit
  de mettre à jour : jamais une bulle de fichier sans nom.
- **Une pièce ouverte se regarde dans Meeshy et n'en sort pas** : ni enregistrer, ni partager, ni transférer, ni
  « Imager ». Sa légende se copie. Un document sans aperçu dans l'application (Office) le dit et ne s'ouvre pas ailleurs.
- **L'envoi reste au texte** (`ComposerAttachmentPolicy.TEXT_ONLY`) tant que toutes les pièces d'un envoi ne sont pas
  scellées de bout en bout, file durable comprise.

**Écarté** : un fichier déchiffré temporaire (le clair survit à un arrêt brutal), un cache d'images ou de lecture sur le
clair, et l'ouverture par une application tierce.

**Ce qui n'est pas protégé** : le serveur voit la taille arrondie du blob, l'heure et le lecteur qui le télécharge. Le
format reste une composition écrite par Meeshy à partir de primitives standard : surface de revue externe (#3710).
