## 2026-12-27 : Les sockets s'ouvrent en WebSocket, et le long-polling est un repli (#26648)

**Statut** : accepté. Remplace l'évaluation P4-1 du 2026-08-22, qui écartait `.forceWebsockets(true)` faute de repli.

**Décision**
- `SocketTransportFactory` bâtit les TROIS transports (inscrit, invité, social) et ouvre en WebSocket.
- `SocketTransportOpening` surveille l'ouverture : sans connexion en 6 s et en ligne, le transport se rebâtit en long-polling, qui remonte de lui-même en WebSocket quand le réseau le permet. Un délai est la seule garde possible : Socket.IO 16.1.1 n'est prévenu ni d'une montée laissée sans réponse, ni d'une ouverture refusée, et sa première connexion n'arme aucune reprise.
- `SocketTransportMemory` retient le blocage en mémoire, par TYPE d'interface (iOS ne donne pas l'identité d'un Wi-Fi sans la localisation), pour les deux sockets. Tout WebSocket ouvert l'efface.
- `SocketServerTrust` vérifie le serveur de la connexion WebSocket : Starscream ouvre sa propre connexion TLS et, sans vérificateur, accepte n'importe quel certificat. `CertificatePinningDelegate` ne couvrait que la session du long-polling, donc la montée d'hier n'était déjà pas vérifiée.
- Aucun battement applicatif : le pong du moteur (25 s) entretient la présence (`AuthHandler.handleEnginePong`) et la fraîcheur d'`appForeground` (fenêtre de 32 s).

**Dépendance** : Starscream devient une dépendance DIRECTE, à la version déjà résolue par Socket.IO (4.0.8), pour son seul protocole `CertificatePinning`. Rien de plus n'est livré.

**Conséquence** : sur un réseau qui bloque le WebSocket, la première connexion d'un processus coûte 6 s de plus. C'est le prix d'une poignée de main au lieu de trois à six requêtes partout ailleurs.
