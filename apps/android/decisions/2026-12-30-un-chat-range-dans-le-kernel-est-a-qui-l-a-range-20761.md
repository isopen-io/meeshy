# Un chat rangé dans le Kernel est à qui l'a rangé (2026-12-30, #20761)

> **Remplacée sur ce point par [#20764](2026-12-31-chaque-compte-a-ses-codes-de-chats-20764.md)** : chaque compte a ses propres codes, donc son propre rangement. Les propriétaires dans l'entrée, le refus de retirer un code et `liftableIds` n'existent plus. Le compte ouvert reste un flux.

**Le défaut.** Les codes des chats survivent au changement de compte, et la liste des chats rangés dans le Kernel était unique sur l'appareil. Un second compte sans Kernel qui ouvrait « Mon Kernel » rendait donc à la liste les chats du premier. Et un chat du premier, demandé sous le second, aurait ouvert un Kernel qui ne peut pas l'admettre, en boucle.

**Décision.** La même loi qu'iOS, tenue par `ConversationShelter` et `EncryptedConversationLockStore`.

| compte ouvert | ce qu'est un chat rangé |
|---|---|
| celui qui l'a rangé | un chat du Kernel, comme avant |
| un autre compte | un simple chat protégé, derrière son propre code ; jamais derrière un Kernel qui ne l'ouvrirait pas |
| personne | rangé, donc jamais nommé |

- **Les propriétaires sont la valeur de l'entrée** (`kernel_<id>` porte les identifiants des comptes). Un chat de groupe que deux comptes rangent porte les deux : ranger ajoute le sien, sortir ne retire que le sien.
- **Une entrée écrite avant cette version (`1`)** revient au premier compte ouvert qui la lit, et ne se partage pas. Une entrée abîmée ne se réécrit pas : elle nomme peut-être quelqu'un.
- **« Pas de Kernel » ou « Kernel effacé »** ne libère que les rangements du compte ouvert. Un rangement qui ne se lit pas reste.
- **Le code d'un chat qu'un autre compte range ne se retire pas** (`removeLock` rend `false`) : ce compte le retrouverait sans aucun code. La feuille le dit, une fois le bon code tapé. Seul compte un compte que l'appareil rouvre sans mot de passe (`KeptAccountSessions`) : retiré de l'appareil, il ne bloque plus rien ; des sessions illisibles comptent comme gardées.
- **« Déverrouiller tout »** n'enlève le code d'aucun chat rangé (`ConversationShelter.liftableIds`), et le nombre affiché à côté ne compte que ce qu'il lève. C'est vrai aussi quand le serveur du compte ouvert ne connaît pas le Kernel, et pour un chat que les deux comptes rangent.
- **Le compte ouvert est un flux** (`OpenAccount`) : tout écran qui suit `shelterFlow` se relit quand il change. Il se lit dans le profil, sinon avec les jetons : hors ligne, le profil peut manquer.

**Preuve.** `ConversationShelterTest` (`:core:model`) ; `EncryptedConversationLockStoreTest`, `SessionOpenAccountTest`, `KernelConversationsTest`, `ConversationLockExitTest` (`:sdk-core`) ; `ConversationListLockCoordinatorTest`, `ConversationLockPinSheetTest` (`:feature:conversations`) ; `KernelChatShelfTest` (`:feature:kernel`) ; `ChatLockGateViewModelTest` (`:app`) ; `SecurityLockViewModelTest` (`:feature:settings`).
