## Un effacement du Kernel interrompu reprend tout seul (#26093)

**Date** : 2026-12-23

- `KernelEraseResumeJob` finit au démarrage, puis toutes les cinq minutes, les effacements restés en DESTROYING depuis plus de deux minutes. Un nœud à la fois par coffre (`SET NX`) ; sans Redis, il passe quand même, car l'effacement se rejoue sans dommage. Il se borne à l'époque effacée.
- Celui qui clôt l'effacement, et lui seul, l'inscrit au journal de sécurité et prévient le propriétaire par courriel : la reprise le fait aussi, deux demandes simultanées ne le font qu'une fois.
- Un changement de code ne s'écrit que sur le code que la session a ouvert, et ferme les autres sessions dans la même transaction : de deux appareils simultanés, seul le premier compte.
- La reprise ne balaie ni les dépôts abandonnés ni les sessions échues : ce ménage reste dans #21490.
- Un conflit d'écriture se rejoue (`settledWrite`, six essais), puis l'erreur remonte. Il ne se lit plus comme un refus au changement de code, ni comme un effacement fait.
- Le lien du courriel n'est plus marqué utilisé avant l'effacement : c'est l'effacement qui le supprime. S'il échoue, le lien vaut encore.
- `POST /me/kernel/setup/finish` accepte `epoch`, celle que `setup/start` a rendue. Différente de l'époque en place : 400 `KERNEL_INVALID_INPUT`, `reason: "epoch"`. Absente : la création se fait comme avant, pour les clients déjà livrés.
