## Une fusion demandée avant le verdict iOS se fait en le disant, et la chaîne qui type mal se découpe d'avance

### Ce qui s'est passé
#25034 (carte unifiée, #25032) a été fusionnée à la demande du porteur pendant que `ios.yml` compilait encore sa tête. Le build des produits de test est tombé sur une seule erreur : `UnifiedMapScreenActions.swift:62: the compiler is unable to type-check this expression in reasonable time`. La cause : une chaîne `filter → compactMap { directory[…].map { init(…) } } → sorted { a == b ? … : (x ?? .public) > (y ?? .public) }`, où chaque fermeture était inférée sans type. `dev` n'a plus compilé jusqu'au correctif du porteur (#25043, 6b93a5d), qui a extrait le tri dans une fonction nommée.

### La règle
- **Une chaîne de plus de deux fermetures qui construit des valeurs et compare des optionnels avec `??` se découpe AVANT de pousser.** On pose des constantes intermédiaires typées (`let kept: [RelationLink]`) et un comparateur nommé (`sorted(by: closerFirst)`). Sans compilateur local, c'est la seule défense contre le délai de vérification de types d'Xcode 26.
- **Quand le porteur demande de fusionner alors que `ios.yml` ou `sdk-tests.yml` tourne encore sur la tête, je fusionne, et je dis dans la même réponse que la compilation n'est pas prouvée.** Ensuite je surveille les deux verdicts jusqu'au bout. Un rouge se corrige sur une branche fusionnée avec `dev`, après avoir vérifié que `dev` ne l'a pas déjà corrigé.
- **Avant de corriger un rouge sur un contenu déjà fusionné, je fusionne d'abord `origin/dev`.** Le porteur ou une autre session a peut-être déjà poussé la correction, et la doubler crée un conflit.

### Pourquoi
Voir la leçon sœur `2026-12-19-un-lot-ios-sans-compilateur-porte-lui-meme-ce-que-la-ci-verifierait.md`. Le compilateur iOS n'est joignable que par la CI. Tout ce qu'il refuserait doit être prévu par la forme du code.
