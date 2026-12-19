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

### Post-scriptum du même jour : ce fichier a été écrit, puis violé par le lot qui l'écrivait

L'audit adversarial de #20970 a relu le lot contre sa propre leçon. Verdict :
le point 3 ci-dessus — « un lot qui ferme UNE émission ne ferme pas un chemin »
— nomme littéralement la phrase à ne pas écrire, et le journal du lot ainsi que
le doc-comment de son témoin employaient **exactement cette phrase** (« le texte
ne part plus vers l'inscrit entré par un lien ÉCHU »), tout en ne nommant qu'un
des trois canaux voisins.

Pire : l'inventaire de ces canaux était lui-même incomplet pour une raison de
LECTURE, pas de mesure. Le harnais montrait `message:new` partant vers
`conversation:<id>`, et son double de `io` n'ayant pas de membres de room, j'en
ai conclu que le lecteur au lien échu ne le recevait pas. Il le reçoit : la
jonction de cette room ne lit que `PARTICIPATION_VIVANTE`
(`handlers/join-user-conversations.ts`), et une échéance de lien ne touche ni
`isActive` ni `bannedAt`. J'avais lu **l'absence d'une room peuplée dans le
double comme l'absence d'un destinataire en production** — un double qui ne
modélise pas une population ne dit rien d'elle, ni dans un sens ni dans l'autre.

Deux additions, donc, qui sont le vrai contenu de cette leçon :

4. **Une émission vers une room PARTAGÉE se juge sur la JONCTION, jamais sur le
   double.** La question n'est pas « qui ai-je vu recevoir ? » mais « qui le
   code fait-il entrer dans cette room ? », et elle se répond dans le site de
   jonction. Un double d'`io` sans membres rend l'éventail d'une room invisible,
   ce qui n'est pas la même chose que vide.
5. **Relire le lot contre la règle qu'il vient d'écrire est une ÉTAPE, pas une
   évidence.** Écrire une règle crée l'illusion de s'y être conformé : on l'a
   formulée au moment où l'on regardait le défaut, et l'on classe la formulation
   comme la correction. Le test est mécanique — prendre la phrase que la leçon
   proscrit, la chercher dans son propre diff.
