# Ouvrir l'app et une conversation ne redemande que ce qui a bougé (2026-12-27, #26647, #26648, #26649, #26651, #26657, #26660)

**Décision.**
- **Les lois vivent dans `:core:model`, les classes ne font que brancher.** `SessionTransitionPlan` (qui se relit à un retour, une reconnexion, un changement de session), `ForegroundCatchUps`, `RetryDecision`, `DeliveryReceiptLaw`, `ActiveCallRowLaw`, `MessagePrefetchPlan`, `MessageWindowQuery` : un seul endroit dit quand une requête part.
- **Précharger un fil, c'est faire sa lecture d'ouverture d'avance** : même requête, même écriture, même instant de fraîcheur (`MessageCacheSource.preload`). L'ouvrir dans les deux minutes ne redemande rien, ensuite un 304 suffit.
- **« Ce fil est déjà lu » se déduit de `sync_meta`**, jamais d'une marque de plus : la ligne est propre au compte et purgée avec lui.
- **Une page garde les langues pour lesquelles elle a été demandée**, avec son validateur (`etagRequestKey`). Le validateur ne repart que pour cette même liste. Une langue gagnée rend le fil périmé tout de suite, même lu il y a dix secondes, et le relit sans cesser de le montrer ; une langue quittée ou rangée autrement ne fait rien relire (`MessageWindowQuery.covers`).
- **Une relance attend le plus grand de l'échelle et de `Retry-After`, plus 0 à 20 % de hasard.** Quitter l'écran l'annule, et un rattrapage de fond n'est jamais rejoué : son prochain déclencheur s'en charge.
- **Une lecture que la passerelle valide ne se retélécharge pas quand rien n'a changé** : l'appelant tient son validateur avec ce qu'il enregistre, ou `KeptReads` garde le corps (demandes d'ami, bloqués, carnet, profil, chiffres d'une personne, conversations partagées, première page de la liste que la feuille de partage relit à chaque ouverture, préférences, demandes de traduction). La liste des routes est écrite, et `ValidatedReadsInventoryTest` la confronte aux interfaces Android et aux gestionnaires de la passerelle. **Une route n'y entre que si son validateur suit son corps, en production aussi** : la fiche d'une pièce jointe reste dehors, la production la sert sous `"<id>-0"`, et un corps gardé rendrait l'adresse qui vient d'échouer.
- **Toute économie qui dépend d'une passerelle récente garde son repli** : clé absente, capacité non annoncée, ligne mince ou champ inconnu ramènent à la lecture d'avant.

**Ce que cela coûte.**
- Une page ne porte que les traductions que le lecteur lit : hors ligne, « voir dans une autre langue » n'offre que celles déjà gardées.
- Gagner une langue relit la page récente de chaque fil à son ouverture, en 200. Les messages plus anciens déjà en base gardent les traductions qu'ils avaient : « Voir en … » va chercher la leur.
- Un fil court déjà lu n'est plus relu au défilement de la liste : un changement de régime (chiffrement) s'y apprend à l'ouverture ou par la socket.

**Écarté.** Un magasin générique de validateurs (ETag) pour toutes les lectures : il n'épargne que des octets et peut figer une valeur ; une lecture `after=` au préchargement, qui manquerait les éditions, les suppressions et les réactions.

**Preuve.** `SessionTransitionPlanTest`, `ForegroundCatchUpsTest`, `RetryDecisionTest`, `DeliveryReceiptLawTest`, `ActiveCallRowLawTest`, `MessagePrefetchPlanTest`, `MessageWindowQueryTest` (`:core:model`) ; `ReplayingCallFactoryTest`, `MessageWindowInterceptorTest`, `KeptValidatedReadsTest`, `ValidatedReadsInventoryTest` (`:core:network`) ; `ThreadPreloadTest`, `ThreadRevalidationsTest`, `MessageWindowReaderLanguagesTest`, `ConversationListMessagePrefetcherTest`, `LiveShareRecipientSourcesTest` (`:sdk-core`).
