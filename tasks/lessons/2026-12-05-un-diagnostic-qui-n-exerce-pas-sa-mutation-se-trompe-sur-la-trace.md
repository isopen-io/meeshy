## 2026-12-05 — Un diagnostic qui n'exerce pas sa mutation se trompe sur la TRACE, même quand il a raison sur la propriété (#21625, #21683)

Le cycle 230 a instruit un rouge de `Web · gardes navigateur · tranche 4` et
écrit une issue remarquable : attribution par bissection de l'historique de CI,
défaut de forme nommé, chaîne de causalité détaillée, et la bonne raison de ne
pas corriger (« je ne peux pas prouver un correctif »). **La propriété qu'elle
nomme est juste** : `menuGone()` attend un détachement, donc « il est parti » et
« il n'est jamais venu » rendent la même réponse, et le témoin ne peut plus
tomber.

**La chaîne qu'elle décrit ne se produit pas.** L'issue écrit : *« `menuGone()`
passe pour la mauvaise raison, Échap atteint la visionneuse, le rouge tombe deux
assertions plus loin »*. Mesuré, en arrêtant en capture le second clic qui rouvre
le menu :

```
EXCEPTION locator.focus: Timeout 30000ms exceeded
```

Le gate **n'atteint jamais `menuGone()`**. Deux lignes plus haut, `.focus()` sur
un élément du menu attend trente secondes, lève, et **emporte les deux
assertions de T5 et les cinq de T6**, qu'aucune ligne n'évalue plus.

### Ce que la vraie trace change

Rien à la réparation — elle est celle que l'issue demande. Tout au COÛT, donc à
la priorité :

| | ce que l'issue décrivait | ce qui se produit |
|---|---|---|
| le rouge | déplacé de deux assertions | `locator.focus`, qui ne nomme ni le menu ni la cause |
| le temps | immédiat | **30 s** |
| les voisins | intacts | **sept assertions jamais évaluées** |

Un témoin qui ne peut pas tomber ne se contente donc pas de se taire : il peut
faire taire ses voisins. Et la mesure coûtait **un écouteur de capture dans un
`addInitScript`** — moins que le paragraphe qui la remplaçait.

> **Une chaîne de causalité lue dans le code est une HYPOTHÈSE, et elle se
> vérifie en exerçant la mutation qu'elle suppose.** Pas la panne — la mutation :
> ici « le menu ne se rouvre pas », posée délibérément, sans attendre qu'un
> runner chargé veuille bien la produire. La propriété perdue se démontre par
> lecture ; la trace, jamais.

Corollaire sur ce qui n'est PAS reproduit : le second volet de l'issue — pourquoi
la réouverture ne prend pas sur un runner chargé — a résisté à sept exécutions
sous bridage CPU (`Emulation.setCPUThrottlingRate`, jusqu'à 20×). **Ne pas
reproduire est une mesure et s'écrit comme telle**, avec le nombre de tours et la
variable qu'on a fait varier : c'est ce qui dit au suivant quelle variable il
reste à essayer, et ici il en reste deux (le binaire Chromium de la CI n'est pas
celui du poste, et l'ordre d'arrivée de la fin d'une vidéo de 7 s ne se simule
pas par un bridage global).

### Et la mutation a rendu un défaut qu'on ne cherchait pas

L'exécution portant la mutation a rendu un SECOND échec, sur une assertion
voisine : `b.height >= 44` comparé à une boîte que le moteur de rendu arrondit —
`44.000030517578125` puis `43.999969482421875` pour le MÊME bouton du MÊME arbre,
à deux exécutions. Un rouge décidé par trois cent-millièmes de pixel, et qui
**DÉCRIT une violation d'accessibilité** : il envoie chercher une régression de
design là où il n'y a qu'un arrondi.

La règle existait, et c'est le plus instructif : `check-calls-effects.mjs:735` la
porte depuis #18607, avec les **mêmes valeurs à la dernière décimale** et la forme
du remède (`TAP_FLOOR - 0.5`). Mesuré : ce fichier l'applique à **4 de ses 10
sites**, et `TAP_FLOOR = 44` est redéclaré dans au moins quatre fichiers.

> **La constante a voyagé, la tolérance non.** Un commentaire de douze lignes qui
> démontre un phénomène à la dernière décimale n'a pas protégé la ligne voisine du
> même fichier — « une règle vaut là où quelqu'un l'a récitée » s'applique aussi
> quand l'énoncé est excellent. Ce qui l'aurait fait voyager n'est pas un meilleur
> commentaire : c'est un plancher de cible PARTAGÉ, constante et tolérance au même
> endroit, pour que le prochain gate ne puisse pas repartir de `>= 44` nu.
