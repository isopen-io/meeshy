## 2026-12-27 : les rejeux couvrent un redéploiement de la passerelle, et un rattrapage de fond ne rejoue pas (#26657)

**Statut** : Accepté

**Contexte** : pendant un redéploiement la passerelle se vide en 20 s (`503`, `Retry-After: 5`), puis le nouveau conteneur démarre. Deux rejeux à cinq secondes abandonnaient après dix secondes, au même rythme sur tous les appareils.

**Décision** :
- **Une échelle de 5, 10 et 20 s** sur `429` et `503`, plus une gigue de 0 à 20 %. `Retry-After` est un plancher, plafonné à 30 s ; au-delà d'une minute, le refus se dit tout de suite.
- **Un `503` signé garde l'échelle courte de 2 et 4 s.** Quand la passerelle répond avec un code et sans `Retry-After` (`SOS_BUSY`, `KERNEL_UNAVAILABLE`), elle est debout : un verrou se libère en un instant et une fonction absente se dit vite.
- **`BackgroundCatchUp.withoutReplay`** : dans cette portée, chaque requête part une fois. Y passent le delta de la liste, la relecture de la cloche, le préchargement des fils, le message d'un push et la relecture des demandes de traduction : leur déclencheur les relancera.
- **Pas de boucle sur la boucle** : le chargement complet de la liste ne redemande plus une page que la couche réseau a déjà rejouée.

**Ce qui rejoue encore** : les lectures d'écran, le fil ouvert et les envois de la file hors ligne. La file abandonne après cinq échecs, en une trentaine de secondes de reculs : sans les rejeux de la couche réseau, un redéploiement marquerait un message comme échoué.

**Écart assumé avec Android** : `RetryDecision` a la même échelle, sans l'exception du `503` signé ni l'abandon au-delà d'une minute.
