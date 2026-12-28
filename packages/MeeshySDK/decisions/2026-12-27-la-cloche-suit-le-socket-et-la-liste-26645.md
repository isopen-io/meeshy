## 2026-12-27 : La cloche suit le socket et la liste, sa requête à part n'est qu'un repli (#26645)

**Contexte.** `GET /notifications` porte le compteur et la passerelle le pousse par `notification:counts`, mais l'app le relisait à part : après chaque liste, à chaque conversation ouverte, et trois fois au lancement.

**Décision.**
- La liste donne le compteur. La lecture prend un repère à son départ (`NotificationCoordinator.counterReading`) : un `notification:counts` arrivé pendant l'aller-retour gagne, et une réponse partie pour un autre compte n'écrit rien.
- Après une écriture ou en quittant la cloche (`ensureUnreadCount`), la requête ne part que si CETTE connexion n'a livré aucun compteur, ou si le dernier a plus de cinq minutes. Ce délai est le filet d'une notification qui expire : elle sort du compteur sans événement.
- Au lancement (`awaitUnreadCount`), deux secondes laissent parler le socket ou la liste ; une passerelle plus ancienne est interrogée ensuite, une fois.
- Ouvrir une conversation ou un post n'envoie son POST de lecture que s'il reste à dire : la décision lit le cache AVANT de le patcher. Une ligne non lue, ou une cloche vide : il part. Aucune ligne non lue : il se tait, pour un post toujours, pour une conversation seulement si la cloche porte tous les non-lus que la passerelle compte. Un fil déjà lu n'envoie plus d'accusé (#26650), et c'est l'accusé qui marquait ces notifications côté passerelle.
- Une cloche porte tous les non-lus à trois conditions (`NotificationCounterFreshness.isFullyHeld`) : le socket est connecté, elle a été relue depuis la dernière coupure, et elle a au moins autant de lignes non lues que le dernier compte DIT par la passerelle. La pastille ne sert pas à cette preuve : un push muet y écrit le badge des conversations.
- Un second geste pendant l'envoi du premier n'envoie rien ; la ligne arrivée entre-temps passe lue dans le cache dès que la requête a rendu.
- Le push de révocation relit toujours : aucun compteur ne l'accompagne.
- Un retour d'arrière-plan ne relit la liste qu'une fois, à la reconnexion du socket ; un filet de deux secondes couvre celle qui tarde. Pendant un appel et sur un passage inactif, rien n'est reconnecté : la relecture part tout de suite.
