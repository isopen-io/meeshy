## L'auteur permet, ou non, de garder le rendu de sa publication dans le Kernel d'un autre (2026-12-25, #22821)

**Contexte.** Dans une scène, le recadrage et la coupe ne sont que des bornes : le fichier servi est la source entière. Le Kernel d'un spectateur ne reçoit donc rien d'une publication composée ou d'une story d'un autre, et rien ne disait que l'auteur le permettait.

**Décision.** `Post.allowKeeping`, posé par l'auteur à la publication (`POST /posts`) et modifiable ensuite (`PUT /posts/:postId`), servi sur la publication et sur l'original d'une republication (`repostOf.allowKeeping`).

- **Absent vaut refus** : publications d'avant, anciens clients, anciens serveurs. Un accord ne se déduit jamais.
- **Il ne se donne pas sur l'œuvre d'un autre** : une republication, même quand son original a disparu ou n'est qu'une copie, garde `false`. Le client lit la permission de l'original.
- **Le client garde le RENDU**, jamais les fichiers source, y compris quand la permission est donnée.

**Limite assumée.** La passerelle sert déjà les fichiers source d'une scène à qui a le droit de la voir, sans quoi elle ne se rejouerait pas : ce champ gouverne ce que l'app propose, pas ce qu'un client modifié peut faire.
