## « Ce que les autres font déjà » peut n'être fait par personne (#20823)

### Le fait

Une issue demandait de porter au web une politique décrite ainsi :

> « La politique est donc par MOTIF, pas « toujours » ni « jamais » — et c'est
> **exactement ce que les deux miroirs natifs expriment**. »

Mesuré : les deux miroirs natifs expriment la moitié de cette politique. La
seconde moitié — celle qui décide s'il faut rouvrir après un refus DÉFINITIF —
n'est exprimée par **aucune** des trois plateformes. Les natifs s'en sortent
parce qu'un écran d'une autre feature arrête l'app, pas parce que leur politique
le dit.

### Pourquoi cette forme d'erreur est coûteuse

Une issue qui dit « fais comme les autres » transforme un travail de CONCEPTION
en travail de COPIE. On ouvre le miroir cité, on lit la fonction, on la
transpose — et on ne pose jamais la question que l'issue a escamotée : *cette
politique existe-t-elle vraiment, et où ?*

> **Une référence à un existant est une AFFIRMATION, comme un compte ou un
> tri.** Elle se vérifie en ouvrant l'existant, et en vérifiant qu'il porte bien
> la propriété qu'on lui prête — pas seulement qu'il porte un fichier du bon
> nom.

Ici le fichier existait, portait le bon nom, et faisait la moitié du travail
annoncé.

### Le signal qui l'attrape

Une politique « par cas » dont le code ne prend **qu'un seul paramètre**.
`retries(afterReason:)` ne reçoit qu'un motif : il ne peut pas, par
construction, décider selon un code. La signature contredisait la prose à
l'endroit le plus facile à lire.

> Devant « c'est ce que X fait déjà », regarder la SIGNATURE de X avant son
> corps : ce qu'une fonction ne reçoit pas, elle ne peut pas en tenir compte.

### Le corollaire : une feature voisine peut masquer l'absence d'une loi

Les natifs ne bouclent pas après `UPGRADE_REQUIRED` — mais c'est un écran de
mise à jour qui arrête l'app, pas la politique de reconnexion. L'absence de
symptôme a donc deux explications possibles, et la plus flatteuse est la
mauvaise :

| explication | conséquence pour les AUTRES cas |
|---|---|
| « la politique le gère » | les quatre autres codes définitifs sont gérés aussi |
| « un écran arrête l'app » | **aucun** des quatre autres n'est gérés — ils n'ont pas d'écran |

**Avant de conclure qu'une loi tient, chercher ce qui pourrait tenir à sa
place** — et vérifier si ce quelque chose couvre toute la classe ou un seul de
ses membres.
