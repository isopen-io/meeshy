# Un code faux fait attendre, et aucun code ne se garde plus en hachage nu (2026-12-30, #15076)

**Le défaut.** Le code d'un chat (4 chiffres) et le code principal (6) se gardaient en SHA-256 sans sel, et s'essayaient sans limite. Téléphone en main, dix mille essais suffisaient ; sur une copie du coffre, une table toute faite.

**Décision.** Portage de `ConversationPinCredential` et `ConversationPinThrottle` d'iOS, mêmes valeurs.

- **Ce qui se garde** : PBKDF2-HMAC-SHA256, 100 000 itérations, un sel par code (`pbkdf2-sha256$<itérations>$<sel>$<dérivé>`). Cela remplace l'Argon2 annoncé par l'ADR-013 : aucune bibliothèque de plus, et le même format que l'iPhone.
- **Les codes déjà posés** se lisent toujours et se réécrivent à la première saisie juste, le code en clair n'étant connu que là. Un coffre qui refuse la réécriture garde l'ancien code valable ; un code changé ou retiré pendant la vérification n'est jamais remis.
- **L'attente** : quatre échecs libres, puis 30 s, doublées à chaque échec, une heure au plus. Pendant l'attente, un essai n'est ni examiné ni compté, même le bon. Le compte vit dans le coffre (`attempts_<clé>`) : fermer l'app ne le remet pas à zéro. Une horloge reculée fait repartir l'attente entière.
- **Un compte par code**, le même par toutes les portes : la feuille d'un chat dans la liste, la porte du fil (bannière, lien, widget), les réglages des chats protégés, « Tout déverrouiller ». Le Kernel a son propre code et ses propres pauses (`:core:kernel`) : rien n'y change.
- **La vérification est lente**, donc quitte le fil principal (`ConversationLockStore.derivation`). `LockPinKeypad` affiche le dernier chiffre aussitôt, ne prend plus rien pendant la vérification, et n'applique un verdict qu'à la feuille qui l'attend encore.
- **La feuille dit combien de temps attendre**, et le garde écrit. Un code que le coffre refuse de garder se dit aussi : il passait pour posé.

**Un code principal illisible est un code posé.** `hasMasterPin` lisait « illisible » comme « jamais posé », et laissait en choisir un nouveau sans demander l'ancien.

**Limite, la même que sur iPhone.** Avancer l'horloge de l'appareil raccourcit l'attente.

**Preuve.** `ConversationPinHardeningTest`, `LockPinKeypadTest`, `LockPinReducerTest` (`:core:model`) ; `ConversationPinAttemptsTest`, `EncryptedConversationLockStoreTest` (`:sdk-core`) ; `ConversationListLockCoordinatorTest`, `ProtectedChatsSettingsTest`, `ConversationLockPinSheetTest` (`:feature:conversations`) ; `SecurityLockViewModelTest` (`:feature:settings`) ; `ChatLockGateViewModelTest` (`:app`) ; `RefusalToastTest` (`:sdk-ui`).
