## 2026-12-29 : Notifications, journal d'appels et écran d'appel ne nomment plus une conversation protégée (#26800)

**Statut** : adoptée (iOS ; Android suit dans #26785, le web n'a pas de verrou local, #26057) · **Issue** : #26800 (sa proposition, appliquée quand le porteur a demandé de compléter les issues restantes) · **Remplace** : le dernier point de `2026-10-24-le-verrou-pin-protege-le-contenu-hors-de-la-conversation.md` (« la bannière garde le nom de l'expéditeur et le titre »)

### Décision

- **Un seul nom neutre, « Conversation protégée »**, dans l'app (`ProtectedConversationName.neutral`) comme dans l'extension (`notification.protected_conversation`). Il dit qu'il se passe quelque chose, jamais où.
- **La cloche** (`NotificationRowPresentation.protected`) : la ligne garde son heure, son état lu et son geste, qui demande le code. Le nom, l'avatar, le groupe, le texte, la vignette, la couleur du type, les boutons et ce que dit VoiceOver s'en vont ensemble.
- **La bannière de l'écran verrouillé** : titre neutre, aucun sous-titre, aucun visage. Le cadrage « communication » d'iOS, qui remettrait le nom et le groupe puis donnerait l'échange à Siri, ne s'applique pas. Le titre du groupe et l'image quittent la charge scellée.
- **Le journal d'appels** : l'appel d'un chat rangé reste à sa place, avec son heure, sa durée et son sens. Il perd son nom, ses participants, « Rappeler », et ne se trouve par aucune recherche.
- **L'écran d'un appel de groupe** : le nom neutre à l'écran, dans la bannière réduite, l'activité en direct, les photos et les montages, et dans CallKit (écran verrouillé, Récents). Les personnes de l'appel gardent leur nom. Rangé pendant l'appel, le groupe change de nom aussitôt, au système comme à l'écran.
- **« Rappeler » disparaît d'un appel manqué de tout chat à code** (`NSEAttachmentPolicy.category`, `pinGuardedActions`) : il dirait qui a appelé, sans code, en faisant sonner la personne. Toucher la bannière mène au fil, derrière son code. #12655 laissait leurs gestes aux appels ; un appel qui sonne les garde.
- **Un vocal, lu ou enregistré** (`ActiveAudioContext.onLockScreen`, `.outsideKernel`) : l'écran verrouillé, le centre de contrôle, CarPlay et l'activité en direct disent « Message vocal » et « Conversation protégée », sans personne, photo ni nom de fichier. Le mini-lecteur de l'app suit la règle du journal. Un code posé pendant la lecture, même en pause, les relit tous.

### Qui est tu, et où

- **Cloche et bannière : tout chat à code, rangé dans le Kernel ou non** (`mayBeLocked`). #26802 traite déjà les deux de la même façon ; la cloche montrait le texte du message ; et une bannière qui dirait le nom de l'un et pas de l'autre désignerait les chats du Kernel.
- **Un vocal sur l'écran verrouillé : tout chat à code.** Il se lit au même endroit que la bannière, sans code lui non plus.
- **Journal, appel et mini-lecteur : les chats du Kernel seulement** (`mayBeInKernel`), la règle de `ConversationListScope.nameable`. Un chat à code garde son nom dans la liste, donc dans le journal. Ce qui s'est dit, lui, se tait pour les deux : la transcription dans la fiche du journal, les sous-titres sur l'écran verrouillé.
- **Un verrou illisible se lit comme posé.** Trousseau fermé, tout chat à code est tenu pour rangé.
- **Le cliché que lit l'extension de notification ne nomme plus une conversation protégée** : ni titre, ni nom choisi, ni catégorie, ni emoji, ni couleur. Il en garde le verrou. Le cliché de l'extension de partage (`share_directory`) garde, lui, le nom d'un chat à code hors du Kernel, puisqu'on peut lui envoyer un partage ; d'un chat du Kernel, il ne garde que l'identifiant.
- **Siri oublie** : l'extension range ce qu'elle lui donne sous la conversation, et l'app l'efface quand la conversation reçoit un code.

### Ce qui reste visible, et pourquoi

- **Un appel qui sonne nomme l'appelant** (#26802) : c'est une sonnerie, il faut savoir s'il faut répondre. Il ne nomme pas le groupe.
- **Un tête-à-tête rangé montre la personne sur l'écran d'appel** : on lui parle. L'activité en direct, le journal et les Récents d'un appel que je lance la taisent. Les Récents d'un appel reçu la nomment : iOS les écrit depuis la sonnerie.
- **La page d'une communauté garde sa liste** : tous ses membres la voient.
- **Le fil de groupage des bannières** (`conversation:<id>`) : un identifiant opaque, qui sert à retirer les bannières au rangement.
- **Les Récents déjà écrits par iOS avant le rangement** : aucune app ne peut les réécrire. Un appel relancé depuis une ligne neutre retrouve le nom si le chat a quitté le Kernel (`CallStarter.calledName`).

### Écarté

- Laisser son nom à un simple chat à code sur l'écran verrouillé : les seules bannières neutres seraient alors celles du Kernel.
- Retirer la ligne de la cloche ou du journal : un message ou un appel manqué serait perdu.
