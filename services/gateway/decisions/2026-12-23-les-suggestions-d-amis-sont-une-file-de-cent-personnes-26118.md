## Les suggestions d'amis sont une file : les 100 dernières personnes encore disponibles, et le bouton Amis annonce les nouvelles (#26118)

**Contexte** : la sélection du jour (#21314) remplaçait celle de la veille. Une personne proposée hier et ni écartée
ni ajoutée n'était plus proposée nulle part, et rien ne disait qu'une nouvelle personne était arrivée.

**Décision** :
- **La file se déduit du journal existant** (`friend_suggestions`, une ligne par personne et par jour) : la ligne la plus
  récente de chaque personne, la plus récente d'abord, bornée à `FRIEND_SUGGESTIONS_POOL_MAX` (100). Aucune table, aucune
  migration : l'historique déjà écrit devient la file.
- **Quitte la file** toute personne ajoutée ou qui m'a invité, déjà liée à partir de Connaissance, avec qui un message
  direct est parti dans un sens ou dans l'autre, bloquée, écartée, ou devenue introuvable. La règle se rejoue à chaque
  lecture ; elle ne dépend d'aucun effacement.
- **Le tirage quotidien garde sa taille** (`dailyLimit`) : la file s'allonge d'autant chaque jour.
- **`suggestedOn`** (jour UTC, facultatif) voyage avec chaque personne. Un ancien client l'ignore, un ancien serveur ne
  l'envoie pas : rien ne s'annonce alors, rien ne casse.
- **« Nouveau » se décide sur l'appareil** : est nouvelle une personne proposée après le jour le plus récent que la vue
  Amis a montré. Vue jamais ouverte : seules les plus récentes comptent. La loi est `newSuggestionCount`
  (`packages/shared/utils/friends-attention.ts`), avec ses miroirs `FriendsAttention.swift` et `FriendsAttention.kt`.

**Alternatives rejetées** :
- *Une date « vue le » en base* : une route et une écriture pour une commodité. Le prix accepté : ouvrir la vue sur un
  appareil n'éteint pas la pastille d'un autre.
- *Une table de file* : une seconde source à tenir d'accord avec le journal.
