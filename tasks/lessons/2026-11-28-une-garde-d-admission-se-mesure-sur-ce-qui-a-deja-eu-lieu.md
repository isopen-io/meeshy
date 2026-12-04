## Une garde d'admission ne se juge pas sur ce qu'elle refuse, mais sur ce qui a DÉJÀ eu lieu quand elle refuse (#20826)

### Le fait

L'issue prescrivait de fermer la double inscription d'une socket en faisant
échouer `_registerUser` — le site qui écrit les cartes de connexion, et donc le
site où le défaut se LIT.

Mesuré en lisant les deux portes depuis leur début : elles joignent les rooms —
personnelles, conversations, appareil E2EE — **avant** d'inscrire. Une garde
posée sur l'inscription aurait donc laissé la socket d'Alice **dans les rooms de
Bob**, à recevoir ses messages, tout en déclarant le rebind refusé.

**Le correctif prescrit produisait un défaut pire que celui qu'il réparait**, et
rien dans sa formulation ne le laissait voir : il nomme le bon symptôme, le bon
fichier, et la bonne méthode.

### La question

> **Qu'est-ce qui a déjà eu lieu quand cette garde refuse ?**

Elle ne se répond pas au site de la garde : elle se répond en lisant la porte
**depuis son début**, ligne à ligne, et en notant chaque effet déjà posé — une
room rejointe, une ligne écrite, un minuteur armé, une présence annoncée, un
seau débité. Une garde placée tard est une garde qui ratifie tout ce qui la
précède.

C'est la leçon du cycle 124 — « un champ de service qui DÉCLARE une restriction
ne la fait pas respecter » — déplacée de la CHARGE d'une notification vers
l'ORDRE d'une fonction. Et c'est la même famille que « une protection de contenu
se mesure sur tout ce que la charge TRANSPORTE » (cycle 125), avec le temps à la
place de l'espace : là on lit l'objet remis ligne à ligne, ici on lit la fonction
d'appel ligne à ligne.

### Le corollaire : la clé décide du placement, pas le goût

Une garde d'identité doit être posée dès que la clé est CONNUE — ce qui n'est pas
le même endroit sur deux portes. Sur la porte inscrite, la clé sort du
`jwt.verify` : le refus précède alors jusqu'aux lectures de base. Sur la porte
invitée, elle vient de la ligne `Participant` : le refus suit cette lecture et
précède la première jonction. **Chercher « un seul endroit » aurait donné un
endroit trop tard pour l'une des deux.**

### Le corollaire d'outillage

Des témoins de comportement exercent les portes qui EXISTENT. Ils ne disent rien
d'une porte FUTURE, et c'est la seconde moitié de la leçon 261. Un témoin de
SOURCE qui dérive la liste des portes du fichier — ici toute méthode
`private async _authenticate…` — et vérifie que l'appel à la loi PRÉCÈDE la
première jonction porte la propriété que les sept autres ne peuvent pas porter.

Il garde un ORDRE, et c'est ce qui le distingue d'un témoin de présence : sous
la mutation « la loi déplacée après le premier `join` », « la porte appelle la
loi » reste vert.
