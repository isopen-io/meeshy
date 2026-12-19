## Une mutation qui ne discrimine RIEN accuse le harnais, pas la propriété (2026-12-14, #23885)

La règle écrite le matin même — *un témoin se justifie par la mutation qui le
DISTINGUE* — suppose qu'une mutation jouée rende un verdict. Mesuré deux fois
dans le même lot : **elle peut n'en rendre aucun**, et les deux causes sont
structurelles, pas des erreurs d'attention.

**Premier cas — le témoin lisait le mauvais COLLECTEUR.** Deux événements de la
même famille partent par deux chemins : `location:live-started` par
`socket.to(room)` (le partageur ne reçoit pas son propre écho) et
`location:live-stopped` par `io.to(room)`. Le premier atterrit donc dans le sac
de la **SOCKET**, le second dans celui du **NŒUD**. Un témoin qui interroge le
nœud pour les deux reste **VERT** sous la mutation qui désarme la garde : il
n'observe pas l'émission qu'il nomme.

> Devant un témoin d'émission, la question n'est pas « quelle room ? » ni « quel
> événement ? » mais **« par quel OBJET cet événement part-il ? »** — et la
> réponse change d'un événement à l'autre dans la même unité, pour une raison
> produit (l'exclusion de l'émetteur), pas par accident.

**Second cas — la propriété n'existe qu'entre DEUX nœuds.** La garde devait être
posée *avant* l'ordre de préemption, parce que cet ordre ferme la paire
`(fil, compte)` sur toute la grappe. Déplacée *après*, elle couperait un partage
vivant sans rien ouvrir. La mutation qui la déplace a laissé **les six témoins
verts** : le canal inter-nœuds (`serverSideEmit`) ne sert jamais son propre
émetteur, donc sur un nœud unique l'ordre n'atteint personne et la fermeture
locale est faite par le code qu'on vient de court-circuiter.

> **Une propriété de GRAPPE ne se prouve pas sur un nœud.** Le harnais à un nœud
> n'est pas « plus simple » : il est AVEUGLE à cette classe de propriétés, et son
> aveuglement se présente comme une absence de défaut. Avant d'écrire qu'une
> place dans le code est justifiée, compter les nœuds que la justification
> invoque.

Ce qui relie les deux : dans les deux cas j'avais la bonne mutation, la bonne
intuition du défaut, et un harnais incapable de rendre le verdict. **Le silence
d'une mutation est une information sur l'INSTRUMENT, jamais sur la propriété** —
et il se lit comme une confirmation que le code est juste, ce qui en fait le plus
cher des silences. C'est la forme la plus générale de #21126 (« une suite sautée
est VERTE ») et de la leçon du matin sur les balayages amputés : à chaque étage,
ce qui n'a pas été mesuré ressemble à ce qui a été mesuré bon.

Corollaire de méthode : quand une mutation ne fait rien tomber, **ne pas conclure
« le témoin couvre déjà »** — chercher d'abord ce que le harnais ne sait pas
exprimer, et le lui apprendre.
