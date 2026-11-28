## Nommer une room n'est plus l'atteindre dès qu'une émission en adresse plusieurs (#20824)

### Le fait

Élargir une diffusion d'UNE adresse à PLUSIEURS (`io.to(room)` →
`io.to([room, …roomsPersonnelles])`) a fait rougir neuf témoins dans quatre
fichiers. Aucun ne décrivait un défaut : tous supposaient l'ARITÉ de `to()`.

Deux formes, et la seconde est la seule intéressante.

**Forme 1 — le double mente par la FORME qu'il accepte.** Trois harnais
faisaient `to: (room) => chain([room], …)` : un tableau y entrait comme **UN
élément**, `rooms.includes(…)` rendait faux, et les prédicats ne voyaient plus
AUCUNE émission. Le symptôme est un témoin qui dit « rien n'est parti » quand
tout est parti — et il envoie chercher dans le code qu'on vient d'écrire. La
réparation est d'aplatir, ce que leur propre `except` faisait déjà juste en
dessous : **la forme juste était à trois lignes de la forme fausse.**

**Forme 2 — le prédicat change de SENS sans changer de texte.**
`e.room === 'user:user-B'` posait la question « cette émission NOMME-t-elle
cette room ? ». Tant qu'une diffusion n'avait qu'une adresse, nommer et
atteindre étaient la même chose. Dès qu'elle en a plusieurs et en EXCLUT
certaines, les deux divergent : la diffusion commune **nomme** la room du
lecteur dont la citation est échue — il appartient à l'audience — et l'en
**retire** par `except`. Le prédicat comptait donc ce lecteur DEUX fois, et
manquait la propriété exacte que le témoin gardait : *il ne reçoit QUE la
variante scellée.*

### La question à poser

> **Ce prédicat demande-t-il « nommé », ou « atteint » ?**

`atteint = nommé && !excepté`. C'est la forme que le fichier frère portait
déjà (`rooms.includes(room) && !excepts.includes(room)`) — écrite, lors de son
propre lot, parce qu'« enregistrer une diffusion de room comme si elle
atteignait TOUT LE MONDE » empêchait d'écrire un témoin d'exclusion.

### Pourquoi c'est dangereux et pas seulement pénible

Parce que la correction évidente est la MAUVAISE. Un `toEqual` sur une room
rougit **pour la forme**, ce qui donne envie de corriger la forme — aplatir,
réécrire l'attendu — et de passer à autre chose. Le prédicat, lui, redevient
vert en ayant cessé de garder sa propriété : il ne rougira plus le jour où
l'exclusion cassera.

> Quand un lot change l'ARITÉ d'une adresse, les témoins qui rougissent sont la
> partie facile. Ceux qui restent VERTS en ayant changé de sens sont le coût
> réel, et on ne les trouve qu'en relisant ce que chaque prédicat DEMANDE.
