# La socket s'ouvre en WebSocket, et le long-polling est un repli (2026-12-28, #26648)

**Décision.** Amende l'ADR-015, qui laissait le transport ouvert, et suit la loi d'iOS (`SocketTransportOpening.swift`) et du web (`socket-io-factory.ts`).
- **La loi est `SocketTransportOpening` (`:core:model`)** : WebSocket d'abord ; refusé, ou sans réponse en 6 s, l'ouverture suivante commence en long-polling. Le blocage se retient par type d'interface, en mémoire seulement.
- **Le WebSocket reste retenté à chaque connexion**, par la montée depuis le long-polling. Sa première trame reçue efface le blocage, et la reconnexion suivante repart directement en WebSocket.
- **Un échec n'accuse le WebSocket que si le réseau était là du début à la fin** : ni hors ligne, ni quand une interface en remplace une autre, ni quand la socket est retirée pendant son ouverture. « Là » veut dire qu'une interface porte le trafic, pas qu'Android l'a validée : un pare-feu qui bloque la validation est de ceux qui bloquent le WebSocket.
- **`SocketTransportSteering` relit la loi à chaque ouverture, y compris celles de la boucle de Socket.IO** : la bibliothèque Java relit ses options à chaque ouverture, mais ne change jamais de transport seule.
- **Le délai est aussi un délai d'appel OkHttp** : il ne court que jusqu'à l'ouverture, donc une montée laissée pendante ne garde ni fil ni connexion.
- **Le long-polling ne passe pas par les intercepteurs REST.** La garde d'URL refuse un chemin à slash final, or `/socket.io/` en porte un : ajouter `polling` à la liste des transports n'aurait rien changé. Le jeton voyage dans la charge de la poignée de main ; l'épinglage du certificat reste, sur le WebSocket comme sur le long-polling (ADR-026).
- **Une exception : l'identité de l'appareil (`ClientInfoInterceptor`) reste sur le long-polling.** La passerelle reconnaît un appareil en appel au `User-Agent` et au `X-Meeshy-Platform` de la PREMIÈRE requête de sa socket (`deviceSignatureOf`, #26712), et la montée en WebSocket ne les relit pas. Sans elle, un appareil revenu d'une coupure par le long-polling passait pour un autre et perdait son propre appel. Une passerelle d'avant #26712 ignore ces en-têtes.
- **Une attente coupée fait reconnecter, elle ne se rejoue pas.** Une attente (`GET` avec `sid`) emporte ce que la passerelle lui rend. OkHttp la rejouait en silence quand sa connexion mourait : le même `sid` recevait la suite, et le message coupé manquait sans déconnexion ni rattrapage. Les attentes ont donc leur propre connexion, sans reprise d'OkHttp ; l'ouverture et les émissions gardent la reprise et le pool commun, où une connexion libre peut avoir été fermée par le réseau. Rien ne change pour la passerelle, quelle que soit sa version.

**Ce que cela coûte.** Sur un réseau qui laisse pendre le WebSocket, la première connexion d'un processus prend 6 s plus l'attente de reprise de Socket.IO (0,5 à 1,5 s). Les suivantes n'attendent plus.

**Écarté.** Reconstruire la socket depuis `SocketManager`, comme iOS : la bibliothèque Swift ne signale pas un WebSocket refusé, la bibliothèque Java si.

**Preuve.** `SocketTransportOpeningTest` (`:core:model`) ; `SocketTransportOpeningOverWireTest` (`:sdk-core`), la vraie bibliothèque contre une passerelle au vrai protocole.
