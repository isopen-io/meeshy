# Les codes des chats suivent l'appareil, pas le compte ouvert (2026-12-30, #20761)

> **Remplacée sur un point par [#26829](2026-12-30-aucune-deconnexion-ne-leve-les-codes-des-chats-26829.md)** : même la dernière déconnexion garde les codes. `ConversationLockExitRule` et `SessionTeardown.keptSessionClosed` n'existent plus. Ce qui compte comme un compte gardé, et ce qui se referme à chaque sortie, tiennent toujours.
>
> **Remplacée sur un autre point par [#20764](2026-12-31-chaque-compte-a-ses-codes-de-chats-20764.md)** : les codes suivent le compte, plus l'appareil. Chacun a les siens, et une sortie n'en efface toujours aucun.

**Le défaut.** « Changer de compte » vidait tout ce que l'appareil range, codes des chats compris, alors que la session du compte quitté restait gardée. Un toucher sur ce compte le rouvrait sans mot de passe, et ses chats protégés s'ouvraient sans code.

**Décision.** La loi d'iOS, en une fonction : `ConversationLockExitRule.wipesLocks(keptAccountIds)`, vraie pour une liste vide. Les codes des chats, le code PIN principal, la liste du Kernel et le code de recherche ne partent que lorsque l'appareil ne garde plus la session d'aucun compte. Tout le reste part à chaque sortie, comme avant.

- **Où la loi se lit** : dans `DefaultSessionTeardown`, au moment de vider, une fois les jetons du compte quitté effacés ou endormis. Une déconnexion, un changement de compte, une fin de session d'invité et la purge d'un démarrage déconnecté (`LaunchPurgeHook`) passent donc tous par elle.
- **Ce qui compte comme gardé** (`DeviceKeptAccountSessions`) : un compte enregistré dont le coffre porte les jetons. Le coffre fait foi, jamais un réglage. En cas d'écart, les codes restent.
- **Compter n'est pas toujours possible.** Un coffre à jetons fermé, recréé après une panne ou une entrée abîmée ne disent pas « aucun compte » : `TokenStore.knownAccountsWithTokens` rend alors `null` et rien ne s'efface. Une nouvelle connexion sur un coffre recréé le remet en foi.
- **Aucun propriétaire.** Les codes ne sont pas rangés par compte (#20764). Effacer « ceux de » qui se déconnecte ouvrirait les chats de l'autre. Le rangement dans le Kernel, lui, a un propriétaire ([décision suivante](2026-12-30-un-chat-range-dans-le-kernel-est-a-qui-l-a-range-20761.md)).
- **Le dernier compte endormi retiré du sélecteur** quand personne n'est connecté emporte aussi les codes (`SessionTeardown.keptSessionClosed`).
- **Une ouverture déjà accordée** vit en mémoire (`ConversationUnlockSessionStore`) et se referme à chaque sortie, avec les laissez-passer du Kernel (`KernelConversations`), la demande d'ouvrir le Kernel (`KernelDoor`), la liste « Chats protégés » et une feuille de code en cours (`ConversationListViewModel`).

**Effet sur les bannières.** Celle d'un autre compte de l'appareil est jugée avec les mêmes codes : elle se tait pour un chat protégé, même reçue sous un autre compte.

**Preuve.** `ConversationLockExitRuleTest` (`:core:model`) ; `EncryptedTokenStoreTest` (`:core:network`) ; `ConversationLockExitTest`, `SessionTeardownTest`, `KeptAccountSessionsTest`, `KernelConversationsTest`, `KernelDoorTest` (`:sdk-core`) ; `ConversationLockFlowViewModelTest` (`:feature:conversations`) ; `LockedConversationBannerTest` (`:app`).
