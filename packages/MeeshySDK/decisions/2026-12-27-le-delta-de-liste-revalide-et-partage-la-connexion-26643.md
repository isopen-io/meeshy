## 2026-12-27 : le delta de liste revalide par `ETag` et partage la connexion d'`APIClient` (#26643)

- `/sync` part sur la session d'`APIClient` : même connexion, même épinglage de certificat. Le délai (15 s) et le refus du cache voyagent avec chaque requête, parce que la session commune porte 60 s et un `URLCache`.
- L'`ETag` d'un delta se garde **seulement après son application entière**, pour le compte et le filigrane qu'elle a laissés (`ListDeltaValidator`). Après une page coupée ou une réhydratation en échec, il refermerait en 304 une fenêtre que le moteur veut relire. En mémoire seulement : un nouveau processus relit une fois.
- Écarté : réduire `fields`. Les lignes servies sont fusionnées dans le cache, pas seulement triées ; une ligne amputée y laisserait des champs périmés.
- Écarté : avancer `updatedAt` d'une ligne quand la socket y applique un message. `Conversation.lastMessageAt` est l'heure d'écriture du serveur, pas celle du message : la ligne serait encore jugée en retard, et un appel ou une réaction manqués pendant une coupure ne seraient plus relus. La relecture disparaît autrement : `/sync` sert la ligne complète (#26660).
