## 2026-12-27 : L'accusé de remise suit ce que la passerelle annonce, et les accusés passent par une porte (#26650)

**Contexte.** La passerelle marque « remis » les destinataires connectés dès qu'elle livre un message, et l'app renvoyait en plus un `POST …/mark-as-received` par conversation et par seconde de messages, puis un autre à chaque ouverture de fil.

**Décision.**
- `MessageSocketProviding.marksDeliveredItself` : vrai quand le `authenticated` de CETTE connexion porte `auto-delivery`. Il tombe avec la connexion (transport perdu, déconnexion, reconnexion) et vaut faux devant une passerelle qui n'annonce rien : l'accusé part alors comme avant.
- Quand il est vrai, ni un `message:new` d'une personne ni une ouverture de fil n'envoient d'accusé de remise. Un avis système en envoie toujours un : la passerelle ne le marque pas. Le push d'un message que la socket a DÉJÀ livré n'en envoie pas non plus (`SocketDeliveredMessages`, 2026-12-28) ; tout autre push garde le sien. La preuve est le message lui-même : l'état de la connexion à l'arrivée du push ne dit pas si elle était ouverte à l'envoi.
- `ConversationReceiptWriter` écrit tous les accusés par `POST /conversations/:id/receipts`. Seul le 404 de ROUTE replie sur l'ancien alias, et ce serveur n'est plus sondé pendant six heures (`GatewayCapability.receipts`). Le 404 de la conversation remonte : la file le tient pour « conversation disparue ».

**Écarté.** Appliquer le `unreadCount` de la réponse : elle n'a pas d'horloge, et une ligne rejouée tard ferait reculer un compteur que `conversation:unread-updated` a déjà avancé.
