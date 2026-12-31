## 2026-12-30 : aucune déconnexion ne lève les codes des chats (#26829)

> **Précisée par [#20764](2026-12-31-chaque-compte-a-ses-codes-de-chats-20764.md)** : les codes gardés attendent LEUR compte ; ceux du compte suivant sont à lui.

### Contexte
Depuis #20761, les verrous restaient tant que l'appareil gardait la session d'un compte. La DERNIÈRE déconnexion les effaçait encore : quelqu'un qui tient le téléphone déverrouillé se déconnectait, se reconnectait par un code reçu par e-mail, et lisait les chats protégés sans leur code. Le porteur a tranché le 2026-12-30 : les codes survivent à la dernière déconnexion.

### Décision
- **Seul un code lève un code.** `sessionDidExit()` referme ce qu'un code avait ouvert (laissez-passer, fenêtre détachée, liste « Chats protégés ») et ne touche ni aux codes des chats, ni au code PIN principal, ni à la biométrie, ni au Kernel, ni au code de recherche, ni aux échecs comptés.
- Aucune sortie n'y échappe : « Déconnexion », session refusée par le serveur, compte retiré de l'écran de connexion, compte supprimé. Une suppression s'annule pendant son délai de grâce : l'effacer sur ce signal rouvrirait les chats.
- `ConversationLockExitRule`, `resetForLogout`, la décision différée d'un trousseau muet et `ConversationLockVault.deleteAll` disparaissent : plus rien n'efface le coffre en bloc.
- La même loi vaut sur Android.

### Alternatives rejetées
- **Demander le code PIN principal avant une déconnexion qui lèverait des codes** : une personne qui l'a oublié ne pourrait plus se déconnecter.
- **Ranger côté serveur la liste des chats protégés, sans les codes** : plus sûr, plus gros ; à voir avec #20764.

### Conséquences
- **Un code PIN principal oublié est perdu pour de bon sur cet iPhone** : ni la déconnexion ni la réinstallation ne le retirent (le trousseau y survit). Le porteur l'a accepté en tranchant.
- Chaque chat s'ouvre et se lève encore avec son propre code à 4 chiffres. L'écran qui crée le code PIN principal dit qu'un code oublié ne se récupère pas.
- **Un autre compte ouvert ensuite sur le même iPhone hérite des verrous du premier**, qu'une déconnexion complète levait avant. Il trouve un code PIN principal déjà posé et ne peut pas choisir le sien. Un chat commun aux deux comptes, protégé par le premier, quitte sa liste ordinaire et demande un code qu'il n'a pas ; si le premier avait posé un code de recherche, « Chats protégés » ne lui est même pas proposé. Rien ne fuit. Ranger les verrous par compte (#20764) en devient prioritaire.
- **Ce lot ne ferme pas tout** : ranger un chat protégé dans le Kernel ne demande pas son code, et le Kernel l'ouvre ensuite sans lui (#26897).

### Témoins
`ConversationPinHardeningTests`, `ConversationLockManagerTests`, `ConversationKernelLocksTests`, `ProtectedChatsCodeTests`, `ConversationPreviewLockTests`, `AuthAccountSwitchingTests.test_noSignOut_wipesTheCodes_notEvenTheLastOne`.
