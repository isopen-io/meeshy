## Un lot iOS écrit sans compilateur porte lui-même ce que la CI vérifierait, car la CI peut ne jamais le juger

*2026-12-19, lot #25010 (PR #25012), corrigé par le porteur dans b224fd063f5 (#25025).*

### Le fait

La PR #25012 a été fusionnée alors que ses verdicts iOS étaient SAUTÉS : le build de l'app n'avait jamais tourné sur sa tête. Le lot n'avait jamais été compilé (un conteneur de session n'a pas Xcode), et `dev` n'a plus compilé. Le porteur a dû corriger trois défauts :

1. **Un argument mal placé, créé par la fusion de `dev`.** `FocalNonMediaBlock` avait reçu `onShareFile` par une autre PR, déclaré avant mes deux nouveaux paramètres. Mon appel dans `FocalRow` passait `onShareFile` AVANT `locationSender` et `sentAt`. En Swift, les arguments étiquetés suivent l'ordre de déclaration : la fusion était propre, mais le résultat ne compilait pas.
2. **Une `Shape` neuve sans `nonisolated`**, alors que la cible compile sous `SWIFT_DEFAULT_ACTOR_ISOLATION = MainActor` et que les autres formes du dépôt le portent.
3. **Deux fichiers neufs absents de `project.pbxproj`.** `apps/ios/CLAUDE.md` dit pourtant que les lignes qui ajoutent la référence d'un fichier neuf se committent.

Le même jour, la suite du SDK est tombée sur `CGSize(width:height: .greatestFiniteMagnitude)`, ambigu sous Xcode 26. Le même fichier écrivait pourtant `CGFloat.greatestFiniteMagnitude` trente lignes plus haut.

### La règle

- **Après toute fusion de `dev`, relire chaque appel de fonction que le lot ÉCRIT vers un type que `dev` a modifié.** Comparer l'ordre des arguments à la déclaration fusionnée, jamais à celle d'avant la fusion. Pour savoir quoi relire : `git diff ORIG_HEAD HEAD -- <fichiers des types appelés>`.
- **Un fichier Swift neuf sous `apps/ios/Meeshy/` part avec sa référence dans `project.pbxproj`, dans le même commit.** Sans `xcodegen` disponible, copier le motif d'un fichier voisin, puis le faire confirmer par `xcodegen generate` en CI.
- **Imiter la forme voisine plutôt que l'écrire de mémoire** : `nonisolated` sur une `Shape` ou une loi pure, le type explicite d'une constante numérique dans un initialiseur.
- **Un lot iOS ne se déclare pas « livré » sur des gardes de texte.** Le verdict, c'est `ios.yml` et `sdk-tests.yml` lancés par dispatch sur la tête, et lus par leur code de sortie. Quand une PR peut fusionner avant eux, son corps le dit en tête : « compilation iOS NON PROUVÉE ».
