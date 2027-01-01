## `isActive` d'une communauté et d'un membre se sert dérivé de la date (#21110)

**Contexte.** `Community` et `CommunityMember` portent un booléen et une date qui disent la même chose. Toute décision se prend sur la date (`deletedAt`, `leftAt`), mais une quinzaine de réponses recopiaient encore la colonne `isActive`, que les trois clients lisent. La colonne ne pouvait donc pas quitter le schéma.

**Décision.** La passerelle ne lit plus la colonne. `servedMember` et `servedCommunity` (`services/community-activity-reads.ts`) calculent le champ servi depuis la date. Le cliquet `community-activity-read-sweep.test.ts` n'admet plus aucune ligne chargée avec la colonne, et `served-activity-21110.mongo.test.ts` pose une colonne fausse puis absente, et donne aux routes un client qui rend `isActive` à l'envers : la liste, la fiche, la recherche, les membres, les entrées (adhésion, retour, ajout, invitation, demande acceptée) et la supervision répondent d'après la date.

**La colonne s'écrit encore, exprès.** La version d'avant la sert depuis la base. Si on cessait de l'écrire en même temps, revenir à cette version après un déploiement raté servirait un `isActive` faux : un membre parti puis revenu resterait « inactif », une communauté fermée depuis resterait « active » dans la supervision. Un serveur plus ancien encore déciderait même sur elle.

**Dernière étape, quand cette version tourne en production** (elle devient la cible du retour arrière) :
- `community-activity-pair.ts` n'écrit plus que la date, et les deux colonnes quittent `schema.prisma` ;
- les index `(communityId, isActive, joinedAt)` et `(userId, isActive)` se refont sur `leftAt` : créer les nouveaux, vérifier les plans, retirer les anciens. Tant qu'ils n'ont pas la date, ils ne servent que par leur préfixe ;
- `2026-12-30-community-member-unique-pair.mongodb.js` juge encore « actif » sur la colonne : elle doit juger sur `leftAt` avant qu'une ligne puisse naître sans `isActive` ;
- deux migrations déjà écrites croient la colonne, et doivent être neutralisées AVANT d'arrêter l'écriture :
  - `2026-11-30-community-activity-pair-coherence.mongodb.js` : avec `APPLY=1`, elle efface `leftAt` là où elle lit `isActive: true` avec une date. Dès qu'un départ n'écrit plus la colonne, elle ferait donc rentrer des personnes parties ;
  - `2026-10-18-community-is-active-backfill` (`src/migrations/named/community-is-active-backfill.ts`) : elle repose `isActive: true` sur toute ligne qui n'a pas la colonne, personnes parties comprises, et donnerait à la précédente de quoi les réadmettre ;
- effacer la colonne des lignes existantes est facultatif, et attend le feu vert du porteur en production.

**Compatibilité.** Aucun champ servi n'apparaît, ne disparaît ni ne change de type. Sa valeur est la même sur toute ligne cohérente, et le relevé du 2026-12-30 n'en a trouvé aucune incohérente, en staging comme en production.
