## Seul le code du Kernel se compte, et il remplace celui d'un dossier (#26902)

Date : 2026-12-31. Décision du porteur : « Le code faux compté c'est uniquement pour accéder au kernel ! Il est possible de reset tous les autres codes avec le code du kernel très simplement. »

Elle remplace L2 de `docs/product/kernel-attachements/conception.md` (« un seul compteur par coffre ») et solde la limite connue de #26896.

### Ce qui se compte

- Seule une ouverture du Kernel (cible `VAULT`) avance l'échelle : pause, courriel, effacement. Un essai interrompu n'y compte que pour cette cible.
- Le code d'un dossier faux, ou interrompu, ne compte pour rien. Juste, il ne remet rien à zéro et ne lève aucune pause.
- OPAQUE vérifie toujours ce code. La place d'essai reste unique par coffre, et la pause du Kernel arrête aussi les dossiers : ouvrir un dossier exige une session du Kernel, donc un dossier n'est jamais un détour vers le coffre.
- Le refus garde sa forme (`WRONG_CODE` et son détail), avec zéro échec et aucun effacement annoncé : les clients livrés le lisent comme « code incorrect ».
- Le journal du propriétaire garde une ligne par code de dossier faux.

### Le code du Kernel remplace celui d'un dossier

La clé CK d'un dossier à code propre est scellée sous HKDF(MK ‖ export_key du dossier). Le code du Kernel seul ne la rouvre pas. L'appareil en dépose donc une seconde enveloppe.

- Clé d'enveloppe : HKDF-SHA256 (RFC 5869), entrée MK, sel `meeshy-kernel/v1`, info `ck-recovery:<dossier>`, 32 octets.
- Copie : AES-256-GCM (NIST SP 800-38D), donnée associée `ck-recovery:<dossier>:<époque>:v1`. Vecteur commun : `packages/shared/fixtures/kernel-crypto.vectors.json`, `recoveryKey`.
- Champ facultatif `KernelCategoryKey.recoveryKey`. Ni migration ni reprise : la copie naît avec un code posé ou changé, ou à la prochaine ouverture du dossier par un client à jour (`POST /me/kernel/folders/recovery`). D'ici là, l'app dit d'ouvrir ce dossier une fois avec son code.
- `code/trial` et `code/finish` portent la même copie. Absente, l'ancienne s'efface : elle ne survit jamais à un code qu'elle n'accompagne pas. Changer le code du Kernel ne change pas MK, donc la copie reste bonne. Recréer le Kernel change l'époque, donc elle ne s'ouvre plus.

**La copie ne sort que d'une ouverture du Kernel qui la demande** (`unlock/finish` avec `recover: <dossier>`). La même requête vient de prouver le code, et un code faux s'y compte. L'état dit seulement `recoverable`. Une session déjà ouverte ne l'obtient pas : un téléphone laissé ouvert ne livre pas les dossiers restés fermés. La session en cours est gardée, le dossier s'y ouvre, et le nouveau code passe par les routes de toujours.

### Ce que cela coûte, et c'est voulu

**Le code d'un dossier ne résiste plus à qui connaît le code du Kernel.** Il protège encore d'une personne à qui l'on tend un Kernel ouvert. Les écrans et la conception ne disent plus qu'il faut les deux codes.

Qui tient une session du Kernel ouverte ne peut pas essayer des codes de dossier à la chaîne : 30 essais par heure et par compte, sur `unlock/start`, pour les seules cibles dossier (`kernel-folder-throttle.ts`). Un code à six chiffres demande alors des années. Un dossier ouvert rend sa place, donc l'usage normal n'attend jamais. Épuisé, seuls les dossiers attendent : ni le compteur du Kernel, ni ses pauses, ni son effacement ne bougent, et il s'ouvre toujours. Le refus est une attente chiffrée (`ATTEMPT_IN_PROGRESS`, `retryAt`), que les clients livrés savent dire. Compteur illisible : le dossier se redemande, le Kernel non.

### Compatibilité

- Ancien client, nouvelle passerelle : `recoverable` et `recovery` s'ignorent. S'il change un code, la copie s'efface et revient à l'ouverture suivante par un client à jour.
- Nouveau client, ancienne passerelle : `recoverable` absent. « Code oublié » ne paraît pas, et l'avertissement du dernier essai reste, puisque ce serveur compte encore.

### Modèle de menace

- **Serveur ou base compromis** : il ne voit ni code, ni MK, ni CK. La copie n'ajoute aucune prise : MK est elle-même scellée sous le code du Kernel. Qui aurait la base ET la clé OPRF n'a plus qu'un code à trouver, celui du Kernel.
- **Substitution** : la donnée associée lie la copie au dossier et à l'époque. Une copie d'un autre dossier ou d'un autre coffre ne s'ouvre pas.
- **Hors du modèle** : un appareil compromis Kernel ouvert, une personne qui connaît le code du Kernel, et un serveur malveillant qui retire ou garde une vieille copie. Aucun audit cryptographique externe n'a eu lieu.

### Écarté

- Servir la copie à toute session ouverte : un téléphone déverrouillé suffirait.
- Une route de remise à zéro à part : elle doublerait la preuve et le compteur de `unlock/finish`.
- Compter à part les échecs d'un dossier : le porteur a tranché l'inverse.
