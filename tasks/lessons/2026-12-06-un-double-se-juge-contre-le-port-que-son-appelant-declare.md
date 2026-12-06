## 2026-12-06 — Un double se juge contre le PORT que son appelant déclare, pas contre la classe qui l'implémente

**Date** : 2026-12-06 · **Cycle** : 241 (#22161) · **Famille** : « un relevé est
une AFFIRMATION, et sa portée en est une aussi » · « un avertissement de
périmètre se périme » (cycle 240)

### Ce que l'issue affirmait

#22161 — ouverte par le cycle 240, qui venait de faire tomber la limite écrite du
cliquet de #22029 — relevait douze suites passant, dans un objet de dépendances :

```ts
rateLimiter: { checkLimit: async () => true },
```

et concluait : « le double réénumère la surface d'une classe qui en a sept —
**deux méthodes sur sept, les cinq autres `undefined`** ». Son plan tenait en une
ligne : convertir les onze sites restants à `limiterInstanceDouble`.

Le raisonnement était bon et l'inventaire mesuré. Il manquait une question.

### Ce que la mesure a rendu

Onze des douze sites ne doublent **pas** `SocketRateLimiter`. Ils doublent un
PORT que la production DÉCLARE :

| production | port déclaré | le double `{ checkLimit }` est |
|---|---|---|
| les dix surfaces d'appel (`call-recording-events`, `call-controls`, …) | `Pick<SocketRateLimiter, 'checkLimit'>` | **COMPLET** |
| la capture (`contentCaptureNotices`, `ContentCaptureHandler`) | `CaptureRateLimiter` — une méthode | **COMPLET** |
| `call-client-reports` (converti par #21946) | la classe entière | partiel, à raison |

Et `tsc` le prouvait déjà : aucun de ces onze sites ne porte de cast, donc le
compilateur les a tous acceptés contre leur contrat réel.

> **Un port étroit n'est pas une occasion de perdre ce que le module gagne :
> c'est ce qui rend la perte IMPOSSIBLE.** Le chemin de production ne peut rien
> appeler d'autre, donc le double n'a rien d'autre à fournir.

Les convertir aurait **élargi onze doubles au-delà de ce que leur production peut
toucher** — soit l'interdit que #22029 avait lui-même écrit, appliqué à
l'envers : « un double complet n'est pas neutre : il REMPLACE ce que la suite
observait ». La prescription d'une issue instruite aurait dégradé onze harnais
justes.

### Pourquoi l'issue s'est trompée, et c'est la partie réutilisable

Elle a cherché la perte **là où elle avait été trouvée la fois précédente**.
#22029 l'avait trouvée dans les doubles, donc #22161 a relevé des doubles ; sa
phrase d'explication le dit sans le savoir — « leur chemin de production appelle
`rateLimiter.checkLimit` EN DIRECT **au lieu de** passer par
`checkSocketRateLimit` » — ce qui range un fait de TYPE sous un accident
d'implémentation. Ce n'est pas un accident : c'est un contrat, et il tient tout
seul.

> La question à poser à un double n'est pas « couvre-t-il la classe ? » mais
> **« couvre-t-il le port que son appelant DÉCLARE ? »**. Les deux questions
> rendent le même verdict quand la production déclare la classe — c'est-à-dire
> exactement dans le cas où le relevé précédent avait été fait.

### Le piège est réel, et sa racine n'est pas un champ

Il vit dans la DÉCLARATION : contre un champ déclaré sur la surface complète,
`tsc` exige sept méthodes et un double partiel ne passe que par un **cast** — que
ces suites posent déjà librement sur leurs autres dépendances (`io: {} as never`).
Trois sites du dépôt étaient dans ce cas, et le plus large n'était pas un champ :
c'était le **paramètre** de `checkSocketRateLimit`, qui déclarait la classe
entière pour n'appeler que `spend`, et qui forçait ses deux relais de passage à
la déclarer aussi.

### Et mon propre balayage a reproduit l'angle mort qu'il corrigeait

La première rédaction du balayage cherchait des champs `readonly x: T;` — un
terminateur point-virgule. Le site le plus large du dépôt finit par une
**virgule**, dans une liste de paramètres : il était absent de mon relevé comme
il était absent de celui de l'issue, pour la même raison de forme. Le
discriminant juste est la VALEUR (un type commence par une majuscule, une valeur
relayée est camelCase ou pointée), jamais la ponctuation.

> **Écrire une règle ne l'applique pas au lot qui l'écrit.** Le dépôt le dit déjà
> d'un commit de #20183 ; ici c'est l'INSTRUMENT, pas le correctif, qui a hérité
> du défaut de l'affirmation qu'il venait mesurer. Un balayage neuf se relit
> contre la question « quelle FORME de mon discriminant exclut ce que je
> cherche ? » avant d'être cru.

### La règle que j'applique désormais

1. Avant de convertir un double, **ouvrir le type du champ qui le reçoit.** Un
   `Pick<…>` ou un port nommé clôt la question sans qu'on touche au harnais.
2. Devant une issue qui prescrit N conversions, demander **« ces N sites
   partagent-ils le contrat, ou seulement le mot par lequel je les ai
   trouvés ? »** (famille de la leçon 261).
3. La réparation d'une largeur de surface est de **NOMMER le port**, jamais de
   geler une ligne d'inventaire : un champ complet rend tout double partiel
   compilable.
4. Un balayage **PUBLIE** ce qu'il ne sait pas résoudre (`indécidable`), jamais
   le verdict le plus grave (`complet`) — deviner y fabriquerait des faux rouges,
   et deviner dans l'autre sens des faux verts.
