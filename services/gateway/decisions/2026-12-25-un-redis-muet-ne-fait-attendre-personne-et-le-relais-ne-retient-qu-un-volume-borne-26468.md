## Un Redis muet ne fait attendre personne, et le relais entre passerelles ne retient qu'un volume borné (#26468)

**Contexte.** `@socket.io/redis-adapter` publie sans attendre, et compte les passerelles (`PUBSUB NUMSUB`) avant toute lecture de salle. Mesuré sur un Redis suspendu (`kill -STOP`) pendant 10 s, avec 40 000 diffusions de 2 ko : le compte n'arrive jamais, et 77 Mo restent en mémoire.

**Décision.**
- Le compte a une échéance d'une seconde, partagée par les appels en vol : la panne se paie une fois. Sans réponse, la passerelle ne se dit seule que si le dernier compte, de moins de 5 minutes, l'a trouvée seule ; sinon la lecture échoue et l'appelant le sait.
- Les diffusions en attente ont un plafond de 8 Mo de contenu, soit 25,5 Mo de mémoire du processus, mesurés à 20 000 comme à 80 000 diffusions (625 Mo sans plafond). Les ordres (sortir d'une salle, couper une session) ont 4 Mo de plus, à eux. Une ligne au journal par panne, une au retour avec le nombre de diffusions non relayées. Les sockets de cette passerelle reçoivent toujours tout.
- `GATEWAY_INSTANCES=1` retire l'adaptateur. Le recensement dit en erreur qu'une seconde passerelle est vivante sous cette déclaration.

**Écarté : `enableOfflineQueue: false` et `commandTimeout`.** Mesuré : l'échéance rend l'appel, mais ioredis garde la commande, donc la mémoire monte autant ; et un ordre de sortie de salle émis pendant la coupure est perdu.

**Compatibilité.** Variable absente ⇒ adaptateur attaché comme avant.
