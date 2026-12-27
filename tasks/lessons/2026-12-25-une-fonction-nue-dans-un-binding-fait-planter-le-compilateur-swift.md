## Une fonction passée telle quelle à `Binding(get:set:)` fait planter le compilateur Swift

**Ce qui s'est passé (2026-12-25).** L'application iOS ne compilait plus sur `dev` après la fusion du lot Kernel
(run 51807277028). Le journal annonçait « Command SwiftCompile failed » et **zéro erreur** : aucune ligne de code
n'était fautive. La cause se lisait dans la trace du compilateur, sous « While evaluating request IRGenRequest » :
`KernelAlertPositionSection.swift`, dont l'interrupteur s'écrivait `Binding(get: { … }, set: choose)`.

**Pourquoi.** Le paramètre `set:` de `Binding` est `@isolated(any) @Sendable`. Y passer une méthode du `MainActor`
demande une adaptation que Swift 6.2.1 (Xcode 26.1.1) ne sait pas générer : il s'interrompt. La vérification des types,
elle, est correcte ; une relecture ne voit donc rien.

**La règle.** Toujours une fermeture : `set: { choose($0) }`. `scripts/check-swift-viewbuilder.sh` refuse le motif en
quelques secondes, sur Linux.

**Lire un échec de compilation iOS sans erreur.** « 0 erreur distincte » ne veut pas dire « panne de la machine » :
chercher `While evaluating request` et `Stack dump` dans le journal, le fichier fautif y est nommé.
