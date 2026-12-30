# Un Keystore qui ne répond pas ne fait pas perdre les codes des chats (2026-12-30, #26785)

**Le défaut.** Le coffre des codes supprimait son fichier au premier échec d'ouverture. Un Keystore pas encore prêt au démarrage, une fois, détruisait tous les codes : les chats protégés et ceux du Kernel revenaient dans la liste ordinaire, sans un mot.

**Décision.** Le coffre des codes prend la porte de la clé de base (`DurableFailureGate`), avec son propre registre (`meeshy_conversation_locks.failures`). Le fichier n'est recréé que sur une signature de clé perdue pour de bon, constatée sur trois lancements consécutifs.

- **Un échec passager** laisse le fichier intact. Ce coffre se relit toute la journée : le même lancement retente l'ouverture, au plus toutes les deux secondes (`mayReopen`), et la liste refait foi dès qu'il répond (`EncryptedConversationLockStore.relist`). La clé de base, lue une fois, garde son comportement.
- **Quatre états** (`VaultCondition`) au lieu de « illisible » : lisible, fermé pour cette fois, douteux (registre illisible), perdu. Seule une perte constatée se dit et s'acquitte. Un coffre fermé pour cette fois n'est jamais acquitté.
- **Une perte se dit une fois**, sur la liste, par le message qui y annonce déjà un chat protégé (`ConversationShelfNotice.LocksLost`). Un coffre qui ne portait aucune entrée n'a rien perdu : on ne dit rien à qui n'a jamais posé de code (`holdsOnlyItsKeysets`).
- **La dernière déconnexion** supprime le fichier même quand le coffre ne s'ouvre pas : sans cela, ses codes reviendraient sous le compte suivant.

**Ce qui ne change pas.** Tant que le coffre ne s'ouvre pas, l'app ouverte ne ferme aucun chat (#19088) et tout ce qui se lit hors d'elle se tait.

**Preuve.** `DurableVaultRecreationTest`, `KeystoreSecureStoreTest` (`:core:datastore`) ; `EncryptedConversationLockStoreTest` (`:sdk-core`) ; `ConversationListLockCoordinatorTest`, `ConversationListShelvesTest` (`:feature:conversations`).
