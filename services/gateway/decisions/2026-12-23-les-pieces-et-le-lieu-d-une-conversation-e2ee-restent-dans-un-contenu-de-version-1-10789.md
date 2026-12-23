## Les pièces jointes et le lieu d'une conversation `e2ee` voyagent dans un contenu de version 1, avec un texte de repli (#10789, #12526)

**Date** : 2026-12-23

**Contexte** : le format d'octobre (`packages/MeeshySDK/decisions/2026-10-25-une-piece-jointe-e2ee-est-chiffree-sur-l-appareil-a-la-maniere-de-signal.md`)
écrivait `v: 2` dès qu'un contenu portait une pièce. Depuis, #13048 a établi qu'un appareil déjà livré ACQUITTE
une version qu'il ne lit pas, puis la perd : le serveur efface l'enveloppe, et une mise à jour ne la rend plus.

**Modèle de menace** : serveur compromis en lecture et actif, attaquant réseau, appareil volé verrouillé. Hors
modèle : appareil déverrouillé compromis, et ce que le serveur voit encore (voir « Ce que le serveur voit »).

**Décision**

- **Le contenu reste `v: 1`.** `attachments` et `location` sont des clés optionnelles, ignorées sans erreur par
  un lecteur qui ne les connaît pas. Un contenu qui en porte une écrit OBLIGATOIREMENT dans `text` une phrase
  qui dit ce que ce lecteur ne montre pas ; `caption` porte ce que l'auteur a écrit. L'écrivain refuse un
  contenu sans cette phrase : rien ne se perd en silence. Une version future ne s'écrira qu'une fois les
  capacités de chaque appareil annoncées (#13048).
- **Un pointeur mal formé fait tomber toutes les pièces**, légende comprise : la phrase de repli s'affiche.
- **Le lieu fixe est scellé** sous `location` (`packages/shared/types/e2ee-sealed-place.ts`) : latitude,
  longitude, nom, adresse, catégorie, bornés. Il ne voyage jamais dans la requête, et l'appareil ne l'écrit que
  dans sa base e2ee. Le lieu en direct garde ses propres signaux scellés. Un lieu en clair posé à côté d'un
  chiffré par un ancien client reste RETENU (`admitSharedPlace`).
- **La réservation des blobs vit dans la transaction** qui écrit la ligne et ses enveloppes. Un blob déjà pris
  défait tout ; un renvoi (même `clientMessageId`) dont les blobs sont déjà sur SA ligne est admis.
- **Un blob compte dans le quota de dépôt du jour** comme tout fichier.
- **Un message à pièces ou à lieu ne se redirige pas vers le tête-à-tête lisible** : seul son texte y partirait.
- **Un appel d'une conversation `e2ee` ne s'enregistre pas** : le fichier de l'enregistrement se téléverse en
  clair vers la bulle de l'appel. La demande est refusée avant toute capture (`E2EE_RECORDING_REFUSED`), et la
  route de rattachement la refuse aussi (`403`, le fichier déposé est effacé), si la conversation est passée au bout en bout entre-temps. Les
  clients livrés disent déjà « enregistrement impossible » pour un code inconnu.

**Alternatives rejetées**

- *`v: 2`* : perte définitive chez les appareils déjà livrés (#13048).
- *Clé absente sans texte de repli* : un ancien appareil afficherait une bulle vide.
- *Lieu en `metadata.location`* : le serveur lirait la position.
- *Enregistrer l'appel et sceller le fichier* : souhaitable, mais demande la voie des pièces scellées dans les
  trois clients ; à ouvrir en lot, l'enregistrement reste fermé d'ici là.

**Ce que le serveur voit** : qu'un message porte N blobs, leur taille arrondie, leur condensat, leur déposant et
leurs dates. Il ne distingue pas un message de lieu d'un message de texte autrement que par la longueur du chiffré.

**Reste requis** : revue cryptographique externe (#3710). Un audit interne ne la remplace pas.
