# Un chat protégé ne se nomme plus hors de lui (2026-12-30, #26800, #26785)

**Décision.** Android suit la décision iOS du 2026-12-29 (`apps/ios/decisions/2026-12-29-un-chat-range-dans-le-kernel-ne-se-nomme-plus-hors-de-lui-26800.md`). Un seul nom neutre, « Conversation protégée » (`conversation_protected_name`, `:sdk-ui`), et deux portées.

- **Ce qui se lit sans code : tout chat à code**, rangé dans le Kernel ou non. Un nom tu pour les uns et dit pour les autres désignerait les chats du Kernel. Un code illisible se lit comme posé (`sealsContentOf`).
  - **La cloche** garde l'heure, l'état lu et le geste de la ligne. Le nom, le visage, le groupe, le texte, la vignette, les boutons, la couleur du type et TalkBack se taisent ensemble (`NotificationSilence`).
  - **La bannière** : `PushConversationLockSeal` retire les noms de la charge, donc de tout ce qui la compose. `MessagingStyle` ne s'y applique pas : il remettrait la personne, le groupe et les messages d'avant le code. Aucun bouton, « Rappeler » compris.
  - **Poser un code retire les bannières déjà posées** par ce chat (`ProtectedBannerClearer`), et une bannière en cours de composition ne paraît pas. Un ancien « Rappeler » mène au fil, derrière son code.
  - **Un vocal**, lu ou enregistré : « Message vocal », « Conversation protégée », sans photo. Un code posé pendant la lecture, même en pause, s'applique aussitôt.
- **Ce qui se lit dans l'app : les chats du Kernel seulement.** Un simple chat à code garde son nom dans la liste de ses propres écrans. Le journal d'appels, l'écran d'appel et le mini-lecteur suivent `isInKernel`.
  - La notification d'un appel en cours et Telecom, qui se lisent sans code, ferment en plus quand le coffre ne se lit pas (`mayBeInKernel`).
  - Dans l'app, un coffre perdu en entier ne ferme rien : c'est la règle de #19088, sans quoi une panne du coffre rendrait l'app anonyme.

**Un appel qui sonne** nomme l'appelant, pour savoir s'il faut répondre, jamais son groupe. Il garde Répondre et Refuser. Il perd « Répondre par message », qui écrirait dans le fil sans son code, ce que la bannière d'un message refuse déjà.

**Ce qui reste visible.** La page d'une communauté. Une personne avec qui l'appel est en cours. Un appel déjà remis à Telecom garde le nom reçu à son début : l'API ne le renomme pas.

**Ce qui n'existe pas sur Android** : les bulles, Siri, l'activité en direct au sens d'iOS. Le résumé d'un groupe de bannières ne nommait déjà personne.

**Preuve.** `LockedConversationBannerTest`, `ProtectedBannerClearerTest`, `IncomingCallGroupTitleNotificationTest`, `MissedCallBackTest`, `VoicePlaybackSessionControllerTest`, `VoiceRecordingOngoingControllerTest`, `MiniPlayerViewModelTest` (`:app`) ; `NotificationsViewModelTest`, `NotificationRowSemanticsTest` (`:feature:notifications`) ; `CallNamePrivacyTest`, `CallHistoryKernelNamesTest` (`:feature:calls`) ; `PushConversationLockSealTest`, `VoicePlaybackCardRulesTest` (`:core:model`).
