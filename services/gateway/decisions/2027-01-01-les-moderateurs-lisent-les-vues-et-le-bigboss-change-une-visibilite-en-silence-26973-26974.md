## Les modérateurs lisent les vues, et le bigboss change une visibilité en silence (#26973, #26974)

**Date** : 2027-01-01 · **Décision** : porteur

### Décision

1. La liste des personnes ayant vu une story, un statut, un post ou un réel s'ouvre à MODERATOR, ADMIN et BIGBOSS, au lieu d'ADMIN et BIGBOSS. AUDIT et ANALYST restent refusés. Chaque lecture écrit sa ligne d'audit avant de rien servir ; une trace qui ne s'écrit pas refuse la lecture. Cela remplace, sur le rang seulement, la décision du 2026-10-09 (#9727).
2. Quand BIGBOSS change la VISIBILITÉ d'une publication, son auteur n'est pas prévenu s'il ne donne pas de raison. La raison est facultative ; donnée, l'auteur est prévenu et la lit. ADMIN peut aussi se passer de raison ; MODERATOR doit en donner une. Dans ces deux cas l'auteur est toujours prévenu, et de tout changement d'audience, pas seulement d'un passage en privé : un cercle vide vaut un passage en privé.
3. Les niveaux Connaissances, Proches et Sang rejoignent les visibilités que l'administration peut poser. Passer d'un cercle à un cercle plus étroit (Amis vers Proches ou Sang) est un resserrement, donc permis.

### Ce qui ne change pas

- Remettre une publication en ligne ne prévient pas son auteur. Choisir une visibilité suit la règle 2, même quand elle lui rend la sienne, sauf si elle lève une mise hors ligne (c'est alors une remise en ligne).
- Changer la visibilité d'une publication hors ligne la remet en ligne : MODERATOR et ADMIN doivent alors donner une raison (`REASON_REQUIRED`).
- Mettre hors ligne, supprimer et traiter un signalement préviennent toujours l'auteur, quel que soit le rang.
- Le journal d'administration garde chaque geste, silencieux ou non.
- L'administration n'élargit jamais l'audience choisie par l'auteur.
- Les favoris restent privés.

### Point juridique ouvert

Le règlement européen sur les services numériques (DSA, article 17) demande d'informer l'auteur, avec les raisons, quand la visibilité d'un contenu est restreinte pour illégalité ou non-respect des conditions d'utilisation. Le geste silencieux n'est donc pas adapté à ces cas : il faut alors mettre hors ligne. Ceci n'est pas un avis juridique.

### Sites

`services/posts/viewerListAccess.ts` · `services/moderation/adminRemovalNotices.ts` · `packages/shared/types/admin-publication-states.ts`
