## Une réponse groupée se compose des routes unitaires, sans règle à elle, et un bloc absent n'est pas un bloc vide (#26659, #26646)

**Contexte.** Une connexion lisait quatorze routes `/relations/<état>`, et l'écran des réglages en lisait une vingtaine, une par domaine. Les liens, les blocages et les comptes étaient relus à chaque fois, et chaque requête payait son authentification, son pré-vol et ses en-têtes.

**Décision.**
- `GET /relations/states?kinds=`, `GET /me/device/settings?domains=` et `GET /relations/:userId/settings?include=` rendent, bloc par bloc, le `data` exact de la route unitaire. **Le bloc est déclaré par sa route** : la même fonction de lecture, le même schéma de réponse, le même compteur de débit, la même porte. `utils/aggregate-blocks.ts` compose et n'ajoute aucune règle. Une règle qui change sur la route change donc sur la réponse groupée.
- Lire en groupe a les effets de lire séparément : le lecteur servi entre au registre, et recevra l'effacement.
- **Un bloc refusé, limité ou en panne est ABSENT**, et les autres sont servis. Le client garde ce qu'il montre et relit la route de ce bloc. `{ items: [] }` reste la seule façon de dire « personne ».
- Chaque bloc prend un jeton au compteur de sa route : la réponse groupée n'ouvre pas un second quota. La réponse a aussi le sien.
- Un nom inconnu est ignoré, pour qu'un client récent puisse demander un état qu'une passerelle plus ancienne ne connaît pas.
- `/relations/states` est `private, no-store` : elle réunit des distances et des états de santé, et change presque à chaque lecture.
- `GET /posts/:postId/comments?replies=N` (#26655) suit la même règle : `repliesPreview` est la première page de la route des réponses, sous la porte de cette route. Là où elle refuse, ou si la lecture échoue, l'aperçu est absent ; vide, il dit « aucune réponse que ce lecteur puisse lire ».

**Écarté.** Relire les routes unitaires par `fastify.inject` : quatorze authentifications et aucune lecture partagée. Rendre `null` pour un bloc en panne : un client le confondrait avec « rien ».

**Compatibilité.** Les routes unitaires restent. Une passerelle plus ancienne répond 4xx à `/relations/states` et à `/me/device/settings`, et répond sans `domains` à la troisième : le client retombe sur les routes unitaires.
