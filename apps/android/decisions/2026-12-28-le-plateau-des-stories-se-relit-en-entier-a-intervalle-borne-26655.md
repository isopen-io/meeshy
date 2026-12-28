# Le plateau des stories se relit en entier à intervalle borné (2026-12-28, #26655)

**Décision.** Une différence (`updatedSince`) ne dit pas qu'une story a quitté mon audience. Dès que ses lignes étaient datées, le plateau ne se relisait plus que par différence : une story retirée au lecteur restait affichée jusqu'à son expiration.
- **En entier au-delà de cinq minutes**, par différence en deçà, tirer compris. Une minute quand une de mes stories est en ligne : une vue s'y compte sans dater la story. Même règle que `stories-delta.ts` et `StoryTrayReads.deltaCursor` (iOS), portée par `StoryDeltaCursor.forReread`.
- **Ce que la lecture entière ne sert plus quitte le cache**, sauf ce qui a été écrit pendant son vol, et sauf si elle s'est arrêtée au plafond de pages. La copie gardée par identifiant (`StoryPostCache`) part avec elle : une vieille notification ne rouvre pas une story retirée. Une story supprimée pendant le vol ne revient pas avec la page.
- **Seule une lecture avance le curseur de la différence.** Une story arrivée en direct est plus récente que celles qu'une coupure a tues : partie d'elle, la différence ne les rendrait jamais.
- **La date est celle de `sync_meta`**, que seule la lecture entière écrit : elle part avec les lignes, à la purge du cache comme au changement de compte. Une différence ne réarme donc plus la fraîcheur.
- **Une relecture à la fois** (`StoryTrayReads`) : la liste et le rail qui se rafraîchissent au même geste, ou deux écrans qui s'ouvrent, partagent la même.
- **Une coupure se rattrape par une lecture partie après elle**, une par fenêtre de dix secondes. Deux écrans qui entendent la même reconnexion n'en font qu'une. Une seconde coupure dans la fenêtre se rattrape à son terme : l'ignorer perdrait la story publiée pendant qu'elle durait.
- **Partager n'est pas toujours juste.** Une lecture surprise en route par la coupure peut échouer : le rattrapage part à sa suite au lieu d'échouer avec elle. Ma story qui vient d'être publiée se lit par une lecture partie après elle (`StoryRepository.refreshAfterPublish`).

**Passerelle.** La route est la même sur dev et en production. Une passerelle qui ne nomme pas les stories disparues les voit partir à la lecture entière suivante.

**Preuve.** `StoryDeltaCursorTest`, `StoryTrayReadsTest` (`:core:model`) ; `StoryCacheSourceTest` (`:sdk-core`), sur le vrai client HTTP.
