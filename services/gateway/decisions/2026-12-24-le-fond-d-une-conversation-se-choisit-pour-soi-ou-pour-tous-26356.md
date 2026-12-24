## Le fond d'une conversation se choisit pour soi ou pour tous, et son fichier ne vit que tant qu'il sert (2026-12-24, #26356)

**Statut** : Accepté. Ce qui se choisit, par qui, et la ligne du fil viennent de la planche validée par le porteur (#26338, lois 6, 7, 12 et 14). La sortie de la route souveraine, qui lit le fichier et quand il s'efface sont des choix de la session, que le porteur peut infirmer.

**Contexte** : le fond d'une conversation était un choix personnel (#10631). Le porteur y ajoute un fond COMMUN et, dans les deux cas, une image ou une courte vidéo. Trois questions en naissent, que le fond personnel ne posait pas : qui l'impose aux autres, qui lit un fichier qu'aucun message ne porte, et quand ce fichier s'efface.

**Décision** :

1. **Un champ, une porte.** `Conversation.sharedBackground` (`{ v: 1, background }`, ou `null`) s'écrit par `PUT|PATCH /conversations/:id`, se sert partout où se sert la durée de vie, et part dans `conversation:updated`. Tout ce qui SORT passe par la lecture tolérante du contrat (`servedSharedBackground`) : un fond écrit par une passerelle plus récente se sert `null`, jamais brut.
2. **Qui règle** : la loi des réglages communs, celle de la durée (`mayChangeCommonSettings`). Un administrateur en groupe, les deux membres en directe, personne sur la conversation globale. Sans ce droit, la réponse est la même quel que soit le fond demandé. **La route souveraine ne règle ni la durée ni le fond** : elle n'écrit aucune ligne dans le fil, et un administrateur de la plateforme changerait la conversation des autres sans que personne sache pourquoi. Elle répond 400 ; la lecture par l'administration reste.
3. **Une photo ou une vidéo s'impose à l'écran des autres.** En directe, elle demande d'être Amis. Chiffrée de bout en bout, la conversation la refuse : le serveur la lirait.
4. **Le commun s'applique à qui le choisit** : son fond personnel revient à « rien de choisi », son accent reste.
5. **Le fichier a deux provenances.** Une pièce déjà envoyée dans cette conversation, en clair et que l'auteur lit encore : son message la gouverne, elle n'est ni marquée ni réécrite. Un dépôt sans message : mesuré sur le FICHIER, jamais sur ce que le client annonce (10 Mio pour une image ; 25 Mio et 30 s pour une vidéo), rendu muet sans réencoder l'image, puis marqué `wallpaperConversationId`. La marque se pose en dernier : marqué veut toujours dire mesuré et muet.
6. **Qui lit un fichier marqué** (`backgroundFileReading.ts`) : qui l'a envoyé, toujours ; les membres vivants, invités compris, tant que le fond commun désigne CETTE pièce. Tout le reste reçoit le même refus. Son adresse nue ne s'ouvre pour personne : une adresse signée, ou la route par identifiant.
7. **Sa vie** (`backgroundFileLife.ts`) : il vit tant qu'un réglage le NOMME, le fond commun de sa conversation ou le fond personnel de qui l'a envoyé. Sinon, le ménage quotidien des orphelins l'efface, ligne et fichier. L'identifiant se cherche dans le réglage tel qu'il est écrit, sans la lecture du contrat : après un retour arrière, un réglage que cette version ne comprend pas garde son fichier. Une lecture qui échoue garde tout.
8. **Le fil** : une ligne par personne tant qu'elle essaie des fonds de suite (`postRepeatableNotice`). Aucune si rien ne change, ni si seuls le voile ou le flou changent.

**Alternatives rejetées** :
- *Lire un fichier sur sa seule marque* : un ancien fond commun, ou le fond personnel d'un autre, resterait lisible de tous les membres.
- *Effacer l'ancien fichier au moment du changement* : il faudrait savoir, dans la même requête, s'il est encore le fond personnel de quelqu'un, et un échec laisserait quand même un orphelin. Le ménage couvre toutes les façons de ne plus être nommé, réglage refusé compris.
- *Demander à Prisma les fichiers d'une conversation* : il envoie ses filtres sous `$expr`, qui ne prend aucun index partiel (mesuré sur MongoDB 8.0.40, `background-file-life-on-mongo.test.ts`).

**Conséquences** :
- L'index partiel `MessageAttachment_wallpaperConversationId_partial_idx` se pose par la migration nommée `2026-12-24-conversation-background-file-index`, AVANT de livrer la passerelle : sans lui, la destruction de chaque conversation relit toutes les pièces sans message de la plateforme (mesuré : 503 lues pour 3 trouvées, 3 avec lui).
- Un fichier qui n'est plus nommé s'efface au ménage suivant, une fois passé son premier jour.
- La destruction d'une conversation emporte les fichiers de tous ses fonds. Celle d'un compte emporte tous ceux qu'il a envoyés : s'il en restait un comme fond commun, le réglage ne désigne plus rien et chacun voit le fond d'origine.
- Un dépôt sans la clé `messageId` (d'avant #19801) ne se choisit pas : le ménage ne le voit pas, il ne s'effacerait jamais.
- Une photo posée en commun AVANT que la conversation passe au bout en bout reste en service, et le serveur sait la lire. Question produit ouverte.
