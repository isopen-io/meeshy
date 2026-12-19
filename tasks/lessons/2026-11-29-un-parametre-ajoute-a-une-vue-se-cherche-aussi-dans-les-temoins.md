## 2026-11-29 — Un paramètre ajouté à une vue se cherche aussi dans les témoins qui la construisent

**Lot** : #20910 (PR #20911) · **Trouvé** : `ios.yml` 46219394503, « Build app (produits de test) »

### Le cas

La pastille de la Chronique demandait à `ProgressionFrontList` une file d'invitations. La house rule
`observed-singleton` interdit `@ObservedObject … = X.shared` : la file est donc devenue un paramètre
OBLIGATOIRE de l'initialiseur membre à membre, passé par le site d'appel. Le relevé des sites a été
fait par `grep -rn "ProgressionFrontList(" apps/ios/Meeshy` : un seul site, `ProgressionView`.

Les deux autres vivaient dans `apps/ios/MeeshyTests` (`GameFicheHierarchyTests`,
`ProgressionNoSidewaysScrollTests`), qui montent la vue pour mesurer ce qu'elle rend. Le bundle de
tests n'a pas compilé : `missing argument for parameter 'invitations' in call`, et l'erreur suivante
(`cannot infer contextual base`) n'en était que la cascade.

### La règle

- **Le relevé des sites d'un initialiseur se fait sur `apps/ios` ENTIER (et `packages/MeeshySDK`), jamais
  sur `apps/ios/Meeshy` seul.** Les témoins qui RENDENT une vue sont des sites d'appel comme les autres.
- Un paramètre sans défaut ajouté à un initialiseur membre à membre est un changement de signature :
  sans compilateur Swift dans le conteneur, seul ce relevé le protège avant `ios.yml`.
- Dans un témoin, passer une instance NEUVE (`GamePhotoInvitations()`), jamais `.shared` : le témoin
  ne doit lire ni écrire la mémoire du singleton.
