# Aucune déconnexion ne lève les codes des chats (2026-12-30, #26829)

**Le défaut.** Depuis #20761, les codes restaient tant que l'appareil gardait la session d'un compte. La dernière déconnexion les effaçait encore : quelqu'un qui tient le téléphone déverrouillé se déconnectait, se reconnectait par un code reçu par e-mail, et lisait les chats protégés sans leur code. Le porteur a tranché le 2026-12-30 : les codes survivent à la dernière déconnexion.

**Décision.** Seul un code lève un code. `DefaultSessionTeardown` ne reçoit plus le coffre des verrous : aucune sortie ne peut l'effacer, ni « Déconnexion », ni une session refusée par le serveur, ni le retrait du dernier compte endormi, ni la purge d'un démarrage déconnecté (`LaunchPurgeHook`). `ConversationLockExitRule`, `ConversationLockStore.resetForLogout` et `SessionTeardown.keptSessionClosed` disparaissent. La même loi vaut sur iPhone.

- **Ce qu'un code avait ouvert** se referme toujours à chaque sortie : `ConversationUnlockSessionStore`, `KernelConversations`, `KernelDoor`.
- **Un compte retiré de l'appareil** ne retient toujours plus un chat dans son Kernel : « Déverrouiller tout », derrière le code PIN principal, le lève.

**Conséquences.**
- Un code PIN principal oublié ne se retire plus en se déconnectant. Sur Android, effacer les données de l'application le retire encore.
- Chaque chat s'ouvre et se lève encore avec son propre code. L'écran qui crée le code PIN principal dit qu'un code oublié ne se récupère pas.
- Un autre compte ouvert ensuite sur le même appareil hérite des verrous du premier, qu'une déconnexion complète levait avant. Il ne peut pas choisir son code PIN principal. Un chat commun aux deux comptes, protégé par le premier, quitte sa liste et demande un code qu'il n'a pas ; un code de recherche déjà posé lui cache même « Chats protégés ». Rien ne fuit. Ranger les verrous par compte (#20764) en devient prioritaire.
- Ranger un chat protégé dans le Kernel ne demande pas son code, et le Kernel l'ouvre ensuite sans lui (#26897).

**Ce qui reste.** Désinstaller puis réinstaller efface toujours le coffre, alors que la sauvegarde des sessions (#14058, #14079) peut ramener le compte sans mot de passe. Fermer ce chemin ferme aussi la seule issue d'un code oublié : c'est une décision à part, #26891.

**Preuve.** `ConversationLockExitTest`, `SessionTeardownTest`, `EncryptedConversationLockStoreTest` (`:sdk-core`).
