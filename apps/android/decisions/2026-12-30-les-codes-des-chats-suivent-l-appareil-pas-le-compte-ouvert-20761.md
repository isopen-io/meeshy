# Les codes des chats suivent l'appareil, pas le compte ouvert (2026-12-30, #20761)

**Le défaut.** « Changer de compte » vidait tout ce que l'appareil range, codes des chats compris, alors que la session du compte quitté restait gardée. Un toucher sur ce compte le rouvrait sans mot de passe, et ses chats protégés s'ouvraient sans code.

**Décision.** La loi d'iOS, en une fonction : `ConversationLockExitRule.wipesLocks(keptAccountIds) = keptAccountIds.isEmpty()`. Les codes des chats, le code PIN principal, la liste du Kernel et le code de recherche ne partent que lorsque l'appareil ne garde plus la session d'aucun compte. Tout le reste part à chaque sortie, comme avant.

- **Où la loi se lit** : dans `DefaultSessionTeardown`, au moment de vider, une fois les jetons du compte quitté effacés ou endormis. Une déconnexion, un changement de compte, une fin de session d'invité et la purge d'un démarrage déconnecté (`LaunchPurgeHook`) passent donc tous par elle.
- **Ce qui compte comme gardé** (`DeviceKeptAccountSessions`) : un compte enregistré dont le coffre porte les jetons. Le coffre fait foi, jamais un réglage. En cas d'écart, les codes restent.
- **Aucun propriétaire.** Les codes ne sont pas rangés par compte (#20764). Effacer « ceux de » qui se déconnecte ouvrirait les chats de l'autre.
- **Le dernier compte endormi retiré du sélecteur** quand personne n'est connecté emporte aussi les codes (`SessionTeardown.keptSessionClosed`).
- **Une ouverture déjà accordée** vit en mémoire (`ConversationUnlockSessionStore`) et se referme à chaque sortie.

**Effet sur les bannières.** Celle d'un autre compte de l'appareil est jugée avec les mêmes codes : elle se tait pour un chat protégé, même reçue sous un autre compte.

**Preuve.** `ConversationLockExitRuleTest` (`:core:model`) ; `ConversationLockExitTest`, `SessionTeardownTest` (`:sdk-core`) ; `LockedConversationBannerTest` (`:app`).
