## 2026-12-31 : chaque compte a ses codes de chats, et n'en partage aucun (#20764)

### Contexte
Deux comptes sur le même iPhone partageaient tout : le code PIN principal, le code de chaque chat, le code de recherche, la biométrie, la liste des chats protégés et le fichier lu par l'extension de notification. Le second compte voyait verrouillés des chats qu'il n'avait pas protégés, et ne pouvait choisir aucun code à lui. Le porteur a tranché le 2026-12-31 : « Chaque compte a son espace et ils ne partagent rien. »

### Décision
- **Un `ConversationLockSpace` par compte.** Il tient tout : codes, essais comptés, ouvertures accordées, code de recherche, chats rangés dans le Kernel, biométrie, liste. `ConversationLockManager` ne fait plus que servir l'espace du compte ouvert : rien n'est à recharger à la bascule, donc rien ne peut être oublié.
- **Au trousseau, tout nom porte son compte** : `<compte>/<nom>` (`ConversationLockKey.scoped`). `AccountLockVault` est la seule vue qu'un espace a du coffre ; il ne sait pas nommer ce qui est à un autre. La liste vit sous `meeshy.lockedConversationIds.<compte>`.
- **L'extension de notification a un fichier par compte**, choisi d'après le compte que le push vise. Son nom porte une empreinte, pas l'identifiant. Un geste de notification se juge lui aussi sur le compte visé, pas sur le compte ouvert. Un push qui ne nomme pas son compte se tait dès qu'UN compte de l'appareil protège le chat.
- **Un appel aussi** (`CallAddresseeLocks`) : l'iPhone sonne pour un compte qui n'est pas ouvert, et le nom d'un chat se tait selon les codes de l'appelé. La sonnerie VoIP porte donc `recipientUserId`, comme les autres pushs.
- **Personne de connecté** : tout chat qu'un compte du téléphone protège reste fermé, et aucun code ne s'essaie ni ne se change.
- **L'identifiant du compte suffit**, sans l'environnement que l'issue proposait d'y joindre : il est unique d'une base à l'autre, et c'est le seul nom qu'un push porte.

### La mise à jour (`SharedLockInheritance`)
Rien ne disait qui avait posé les codes communs. Chaque compte présent sur le téléphone en reçoit donc une copie : exactement ce qu'il avait déjà devant lui, qu'il change ensuite sans toucher aux autres. Un chat rangé dans le Kernel ne va qu'au compte qui l'a rangé.

**Les héritiers se comptent une seule fois**, au lancement et avant toute connexion (`SharedLockHeirs`). Un compte ouvert ensuite pour la première fois ne reçoit rien, même si la passation n'est pas finie. Un compte retiré de la liste avant la mise à jour hérite aussi : ce que l'app garde à son nom (`DeviceAccounts`) le désigne encore, et il retrouve ses verrous en revenant. Des codes que rien ne rattache à un compte restent au trousseau, à personne.

Aucun verrou ne tombe en route. Les codes communs ne s'effacent qu'une fois tous les comptes servis. Trousseau scellé, écriture refusée, app tuée, liste des comptes pas encore lue : rien ne se conclut, le compte lit encore les codes communs, et la passation se reprend. Ce qu'un compte a changé ou levé entre-temps ne lui est pas rendu.

### Alternatives rejetées
- **Attribuer le coffre à un seul propriétaire, ou à qui prouve le code PIN principal** (proposé par l'issue) : les autres comptes auraient perdu d'un coup le code de leurs chats.
- **Recharger un coffre commun à chaque bascule** : tout ce qui lit entre la bascule et le rechargement voit les codes du compte quitté.

### Conséquences
- Deux comptes membres du même groupe le protègent chacun avec leur code ; l'un peut le laisser ouvert.
- Juste après la mise à jour, les comptes ont encore les mêmes codes, jusqu'à ce que l'un d'eux les change.
- Un compte retiré du téléphone avant la mise à jour retrouve ses codes en revenant : ce que l'app garde à son nom (synchronisation des préférences, rangement du trousseau, accueil terminé) le désigne encore. Il repart sans code si ces traces manquent : app réinstallée entre-temps, ou compte retiré avant la version qui les écrit.
- Les héritiers se comptent au lancement du processus, avant qu'un lien de connexion puisse ouvrir un compte neuf, et seulement si le trousseau a répondu.
- Le jeton rafraîchi en arrière-plan écrivait une liste de comptes réduite au compte ouvert. `SavedAccountsFormat.known` relit le trousseau d'abord : sans cela, la passation aurait oublié les autres.
- Oublier son code PIN principal ne touche que son compte.
- Un compte SUPPRIMÉ emporte ses codes (`forgetDeletedAccount`) ; une déconnexion ou un retrait du téléphone les gardent.
- La même loi vaut sur Android.
