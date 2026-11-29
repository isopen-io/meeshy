## « Qu'est-ce qui part à côté ? » se redemande à chaque ÉVÉNEMENT du même envoi, pas seulement à côté du champ gardé

La leçon 275 énonce qu'une protection de contenu se mesure sur tout ce que la
charge TRANSPORTE — texte, fichier, nom, taille, URL — et elle se lit
naturellement comme une question posée à UNE charge : « l'objet que ce site
remet contient-il autre chose que ce que je viens de garder ? ». Le cycle 125
l'avait trouvée en relisant l'objet littéral ligne à ligne.

Le lot #20970 l'a rejouée d'un cran plus haut, et la forme est différente.
`MessageHandler.broadcastNewMessage` est un site qui émet **trois** événements
pour un seul message : `message:new` vers la room de conversation, puis
`mention:created` vers les rooms PERSONNELLES des nommés, puis
`conversation:updated` vers les rooms personnelles de **tous** les participants.
Le lot gardait le deuxième. Le harnais écrit pour en juger la charge affichait
les trois — et la troisième portait
`lastMessagePreview: '@bob @carol le code du coffre est 4815'` vers
`user:<bob>`, le lecteur au lien ÉCHU dont on venait précisément de retirer
`mention:created`.

Le texte intégral partait donc vers la même room, dans le même tour de boucle,
par un autre événement, sans aucune clause de lien. Aucune relecture de l'objet
littéral de `mention:created` ne pouvait l'attraper : il n'est pas À CÔTÉ du
champ gardé, il est à côté de l'**émission** gardée.

> Un site de diffusion n'a pas une charge, il a un ÉVENTAIL. La question à lui
> poser n'est donc pas seulement « que contient cette charge ? » mais **« quels
> AUTRES événements partent du même site, vers qui, et avec quoi ? »** — et la
> réponse se lit sur les émissions réelles d'un harnais, pas dans le fichier.

Trois conséquences pratiques :

1. **Le harnais qui prouve une garde doit afficher TOUT ce qui est émis**, pas
   seulement l'événement visé. `makeChainableIO` (`__tests__/helpers/`) retient
   room + événement + charge pour chaque émission : filtrer par événement au
   moment de l'`expect` et non au moment de la capture coûte une ligne et rend
   l'éventail entier lisible. C'est ce filtrage tardif, et rien d'autre, qui a
   rendu la fuite voisine visible.
2. **Un défaut voisin se CONSIGNE, il ne se gèle pas.** L'écrire en témoin —
   « `conversation:updated` porte bien l'aperçu vers ce lecteur » — le
   documenterait comme voulu. Il va dans l'issue qui porte son arbitrage
   (ici #20968 : fermer à la JONCTION ou par ÉMISSION, décision du porteur) et
   dans le doc-comment du témoin, qui dit pourquoi il n'est pas couvert.
3. **Un lot qui ferme UNE émission ne ferme pas un chemin.** Le commentaire de
   clôture doit nommer l'événement, jamais le chemin : « le chemin d'envoi
   n'envoie plus le texte au lien mort » aurait été faux de deux tiers, et c'est
   exactement la forme d'affirmation trop large que l'audit de #20897 avait déjà
   reprochée à son propre lot.
