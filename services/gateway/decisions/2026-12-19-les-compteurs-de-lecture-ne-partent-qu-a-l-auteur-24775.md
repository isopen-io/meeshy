## Les compteurs de lecture d'une publication ne partent qu'à son auteur (2026-12-19, #24775)

**Statut** : Accepté

**Contexte** : directive porteur du 2026-12-19 — « lorsqu'on partage une story, un post ou un réel, on ne voit le nombre de vues que si et seulement si on en est l'auteur ». #24747 a rendu les trois clients muets à l'affichage. La passerelle servait toujours `viewCount` et ses voisins à tout lecteur de toute surface : `GET /api/v1/posts/feed` lu par un compte de recette rendait les vues des posts et des réels des autres (staging, 2026-12-19).

**Décision** :
1. **Une loi unique**, `services/posts/viewStats.ts` : `mayReadViewStats(post, viewerId)` est vrai si et seulement si le lecteur a un compte et qu'il est l'auteur (`authorId`, sinon `author.id` — le plateau des stories ne lit pas `authorId`). `withViewStatsFor(post, viewerId)` projette la publication et, récursivement, l'original imbriqué (`repostOf`) sous SON auteur.
2. **La famille gardée est dérivée, pas choisie** : les compteurs de lecture de `postCounters.ts` (`POST_COUNTERS` : vues, impressions, ouvertures, vues qualifiées, lectures, parts anonymes, vues uniques) et leurs ventilations (`POST_BREAKDOWNS`). L'engagement public (j'aime, commentaires, republications, partages, favoris, réactions) reste servi à tous.
3. **Rétrocompatible (#9223)** : pour tout autre lecteur, la clé reste et la valeur se tait — 0 pour un compteur, `{}` pour une ventilation. Aucune clé n'est ajoutée à une projection qui ne la portait pas. Un ancien client affiche 0, ce qu'il affichait déjà pour une clé absente ; les fusions socket des trois clients REMPLACENT la publication par la charge reçue et ne voient aucune clé disparaître.
4. **Fail-closed** : lecteur sans compte ou auteur inconnu ⇒ rien. La loi ne connaît aucun rôle : un ADMIN non auteur reçoit ce que reçoit un lecteur ordinaire, comme pour la liste d'audience (#7407). La liste des spectateurs garde sa route dédiée (`viewerListAccess` : l'auteur, et l'administrateur sous trace d'audit).
5. **Où elle s'applique** — charger n'est pas servir, la passerelle continue de LIRE ces compteurs :
   - `withMentions` (toute charge SERVIE : fil, listes, hashtag, carte, communauté, favoris, réels, stories et leur plateau, humeurs, fiche, réponses d'écriture), par le `viewerId` que porte désormais le `WireReader` (`wireReaderFromRequest`, et `readerSeparatedFrom`, dont le lecteur filtré fait foi) ;
   - une charge de DIFFUSION (`WIRE_BROADCAST`) garde ses compteurs, et `emitPostToAudience` décide par destinataire : la salle de l'auteur les reçoit, les amis, la salle de la publication et ses spectateurs les reçoivent muets ;
   - `chargerPostsParSon` (page d'un son, deux adresses), qui sert sa propre projection sans `withMentions`.

**Hors de cette décision** :
- `story:viewed` part à la seule salle de l'auteur (inchangé).
- Le classement du fil et des réels lit `viewCount` parmi d'autres signaux : un ORDRE qui dépend d'une valeur la révèle en partie (leçon de la présence) ; non traité ici.
- `loadSoundStats` sert la somme des vues des publications PUBLIQUES d'un son : un agrégat, qui se réduit aux vues d'une seule publication quand un son n'a qu'un usage ; non traité ici.
- Le type partagé `Post.viewCount` reste `number` requis : la valeur servie à un non-auteur est 0, conforme au type.
