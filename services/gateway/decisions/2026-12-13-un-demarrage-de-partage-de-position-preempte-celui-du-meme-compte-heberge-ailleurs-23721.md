## Un démarrage de partage de position préempte celui du même compte hébergé ailleurs (#23721)

**SQUELETTE — en cours d'instruction.** Cycle 290 de la routine d'amélioration
continue du temps réel, suite des cycles 288 (#23701) et 289 (#23722). Famille du
constat C8 de #21081 ; jumeau côté DÉPART de #23711.

### Le fait

`_openSession` appelle déjà `_closeSession(key)` avant d'écrire, et son
commentaire décrit EXACTEMENT ce défaut : « un redémarrage remplace la session
précédente : sa minuterie doit mourir avec elle, sinon l'ancien terme retirerait
le NOUVEAU partage ». Les deux ne touchent que la `Map` d'INSTANCE.

Deux appareils d'un même compte qui démarrent dans le même fil sur deux nœuds
laissent donc DEUX entrées, et depuis #23600 la lecture est miroitée : un arrivant
reçoit deux `location:live-started` pour le même `userId`, l'ordre dépendant de ce
que `fetchSockets()` rend — donc non déterministe, et pouvant élire la position
FIGÉE. L'entrée orpheline porte en outre sa propre minuterie : à son terme, elle
diffuse un `stopped` qui retire l'épingle du partage ENCORE VIVANT.

### La direction

L'ordre `stopped` de #23711 est exactement ce qu'un démarrage doit émettre : il
nomme une PAIRE `(fil, compte)` et ferme l'entrée partout où elle est, minuterie
comprise, **EN SILENCE**.

À instruire et à écrire ici :
- pourquoi le relais va au VERBE et non dans `_openSession` ;
- la question de la rétractation, TRANCHÉE (le `started` du démarrage écrase déjà
  l'épingle chez les clients ; un `stopped` diffusé arriverait APRÈS lui) ;
- ce que le silence ne couvre pas, et qui le couvre.
