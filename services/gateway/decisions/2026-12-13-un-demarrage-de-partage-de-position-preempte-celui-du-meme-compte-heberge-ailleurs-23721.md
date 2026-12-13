## Un démarrage de partage de position préempte celui du même compte hébergé ailleurs (#23721)

**2026-12-13.** Cycle 290 de l'amélioration continue du temps réel, suite des
cycles 288 (#23701) et 289 (#23722). Jumeau de #23711 côté DÉPART ; huitième lot
de la famille ouverte par le constat C8 de #21081.

### Le défaut

`_openSession` appelle déjà `_closeSession(key)` avant d'écrire, et **son
commentaire décrit exactement ce défaut** : « un redémarrage remplace la session
précédente : sa minuterie doit mourir avec elle, sinon l'ancien terme retirerait
le NOUVEAU partage ». Les deux ne touchent que la `Map` d'INSTANCE, donc la
préemption s'arrêtait au nœud du second appareil.

### La prémisse de l'issue était FAUSSE, et sa correction rend le défaut plus net

#23721 annonce « un arrivant reçoit **deux** `location:live-started` pour le même
`userId`, et l'ordre dépend de celui que `fetchSockets()` rend — donc non
déterministe ». **Mesuré : faux sur une grappe à deux nœuds.**

`LiveLocationReplay._liveSessionsOf` DÉDOUBLONNE par `userId` et pose le LOCAL
d'abord, avec sa raison écrite sur place — « le premier gagne, et le local est
posé d'abord […] sans cette clé, un partage local serait rejoué deux fois ».

Le défaut réel est donc **plus net, et pire à sa façon** :

| qui sert l'arrivant | ce qu'il recevait |
|---|---|
| le nœud de l'appareil 2 (frais) | la position VIVANTE — correct par accident |
| **le nœud de l'appareil 1 (périmé)** | **la position FIGÉE, déterministement**, parce que le local gagne |
| un TROISIÈME nœud | ce que la grappe rend en premier — là, et là seulement, non déterministe |

> **La clé de déduplication avait été posée pour une AUTRE raison que celle-ci.**
> Elle masque le symptôme que l'issue annonce tout en laissant vivre un symptôme
> voisin que l'issue ne nomme pas : non pas « deux épingles », mais « l'épingle
> dépend du nœud qui te sert ». Une prémisse d'issue est une affirmation ; elle se
> vérifie en lisant le résolveur, jamais en le supposant.

Le second défaut, lui, est exactement celui que l'issue décrit : l'entrée
orpheline porte sa propre MINUTERIE, et à son terme elle diffuse un `stopped` qui
retire l'épingle du partage ENCORE VIVANT.

### La décision

**Le démarrage émet l'ordre `stopped` de #23711**, sans nouvelle forme : il nomme
une PAIRE `(fil, compte)`, ferme l'entrée partout où elle est, minuterie comprise,
et il le fait **EN SILENCE**.

**La question de la rétractation est tranchée par le silence, et c'est le critère
de fin de l'issue.** Un `stopped` DIFFUSÉ arriverait APRÈS le `started` que le
démarrage émet juste en dessous, et retirerait l'épingle qu'on vient de poser. La
forme `stopped` ferme sans diffuser pour cette raison exacte — son doc-comment le
dit déjà (« rediffuser annoncerait deux fois la même fin ») — et c'est ce qui en
fait la forme JUSTE ici, sans qu'il faille en inventer une cinquième.

La convergence de l'épingle chez les clients est donc portée par le `started` du
démarrage, que les clients rangent par `userId` de pair distant : il écrase la
précédente.

**Le relais est au VERBE, pas dans `_openSession`.** Un relais posé dans un EFFET
est ce que `liveLocationStopRelay.ts` interdit, et ce qui boucle. `_openSession`
n'est aujourd'hui atteignable par aucun ordre, donc la boucle serait
inatteignable — mais la règle ne se relâche pas sur une propriété d'atteignabilité
qu'un lot suivant peut changer.

### Ce que le silence ne couvre pas, et qui le couvre

Un pair qui a reçu le `started` de l'appareil 1 mais pas celui de l'appareil 2
garde une épingle figée. Les deux diffusions ont le même filtre (`blockRelated`),
donc l'écart suppose un BLOCAGE survenu entre les deux démarrages — et dans ce
cas c'est `cutPair` qui retire l'épingle du bloqueur, depuis #16794 et sur tous
les nœuds depuis **#23722** (cycle 289, la veille de ce lot). Le trou est donc
fermé par le lot précédent, pas par celui-ci.

### Preuve

- `LocationHandler.startPreempts-23721.test.ts` — **8 témoins**, dont **trois qui
  attestent le comportement d'AVANT** (sans canal : l'hôte de l'entrée périmée
  sert la position figée, et son terme retire le partage vivant).
- **ROUGE PROUVÉ trois fois** : aucun relais ⇒ 3 · la forme DIFFUSE
  (`expire-member`) au lieu de fermer en silence ⇒ 2 · l'ordre nomme la mauvaise
  conversation ⇒ 3.
- `npx tsc --noEmit` : 0. Famille `LocationHandler` / `liveLocation` : **16 suites
  / 220 témoins** verts.

### Ce qui reste, nommé

- **#23727** — aucun client ne coupe son GPS sur une rétractation. Inaccessible
  tant que la CI des PR est gelée (#23768).
- **#23699** reste le dernier suivi ouvert de la famille #23599, et reste LATENT.
