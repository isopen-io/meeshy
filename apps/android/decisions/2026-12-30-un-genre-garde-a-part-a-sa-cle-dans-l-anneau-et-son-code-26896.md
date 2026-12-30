# Un genre gardé à part a sa clé dans l'anneau du Kernel, et son propre code (2026-12-30, #26896)

**Le besoin.** Messages, publications et communautés gardés dans My Kernel peuvent avoir chacun leur code. Le contrat est celui de la passerelle (`services/gateway/decisions/2026-12-30-un-genre-garde-a-part-dans-le-kernel-a-son-dossier-et-son-code-26896.md`), la référence est `KernelApartFolders` d'iOS.

**Décision.**

- **La clé d'un genre à part vit dans `KernelKeyRing`**, avec les autres : elle s'efface dans le même geste que la sortie du Kernel. Elle n'y a jamais de clé de dépôt, car un ajout va toujours au dossier commun `KEPT`.
- **`KernelApartFolders` tient les lignes et le rangement**, `KernelKeptMoving` ne fait que changer l'enveloppe d'une clé et la rouvrir avant l'envoi. `KernelKeptReader` lit une ligne sous la clé qu'on lui donne, pour les deux sortes de dossiers.
- **Un seul verrou pour lire, ranger et changer un code.** Il se prend après celui de la liste commune, jamais avant.
- **Un dossier refermé pendant une lecture lève `KernelLeftDuringOperation`**, que le coffre ignore. `SessionRequired` fermerait tout le Kernel.
- **La minute de grâce est la même loi que celle des dossiers de médias** (`KernelFolderGrace`). Elle ne part pas tant que la puce est à l'écran.
- **Un retrait dû refusé par un 403 reste dû et n'arrête pas les suivants** : l'élément est peut-être dans un dossier refermé.

**Preuve.** `KernelApartFoldersTest`, `KernelKeptServiceTest` (`:core:kernel`) ; `KernelApartScreenTest` (`:feature:kernel`).
