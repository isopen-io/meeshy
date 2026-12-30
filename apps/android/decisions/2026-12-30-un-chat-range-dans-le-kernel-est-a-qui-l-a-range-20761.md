# Un chat rangé dans le Kernel est à qui l'a rangé (2026-12-30, #20761)

**Le défaut.** Les codes des chats survivent au changement de compte, et la liste des chats rangés dans le Kernel était unique sur l'appareil. Un second compte sans Kernel qui ouvrait « Mon Kernel » rendait donc à la liste les chats du premier. Et un chat du premier, demandé sous le second, aurait ouvert un Kernel qui ne peut pas l'admettre, en boucle.

**Décision.** La même loi qu'iOS, tenue par `ConversationShelter` et `EncryptedConversationLockStore`.

| compte ouvert | ce qu'est un chat rangé |
|---|---|
| celui qui l'a rangé | un chat du Kernel, comme avant |
| un autre compte | un simple chat protégé, derrière son propre code ; jamais derrière un Kernel qui ne l'ouvrirait pas |
| personne | rangé, donc jamais nommé |

- **Le propriétaire est la valeur de l'entrée** (`kernel_<id>` porte l'identifiant du compte). Une entrée écrite avant cette version (`1`), ou abîmée, n'est à personne : elle est à qui la lit. Un chat que deux comptes rangent porte les deux, et ne quitte que le Kernel de celui qui l'en sort.
- **« Pas de Kernel » ou « Kernel effacé »** ne libère que les chats du compte ouvert, et ceux qui ne sont à personne.
- **« Déverrouiller tout »** n'enlève le code d'aucun chat rangé, quel que soit le compte (`ConversationShelter.liftableIds`), et le compte affiché à côté ne les compte pas.
- **Le compte ouvert est un flux** (`OpenAccount`) : tout écran qui suit `shelterFlow` se relit quand il change.

**Preuve.** `ConversationShelterTest` (`:core:model`) ; `EncryptedConversationLockStoreTest`, `KernelConversationsTest`, `ConversationLockExitTest` (`:sdk-core`) ; `KernelChatShelfTest` (`:feature:kernel`) ; `ChatLockGateViewModelTest` (`:app`) ; `SecurityLockViewModelTest` (`:feature:settings`).
