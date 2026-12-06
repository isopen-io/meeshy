## Une énumération d'appelants ne trouve pas les portes qui n'appellent pas le verdict

**Date** : 2026-12-04 · **Lots** : #21492, #21495–#21498, #21501 (suites de l'audit de #20718) · **Trouvé par l'audit adversarial, contre moi, pour la troisième fois du même chantier**

### Ce qui s'est passé

Pour fermer « on ne réagit que sur ce qu'on peut voir » (#20721), j'ai **énuméré
les appelants** de `canUserInteractWithThread` et de `canUserConsumeThread`. Cette
énumération était juste, elle m'a donné le bon emplacement pour la règle, et elle
a produit quatre portes fermées et une exemption correctement gelée.

L'audit en a trouvé **cinq de plus**, toutes du même genre :

- lister les réponses d'un commentaire — son argument est un `commentId`, elle
  n'appelle pas la loi ;
- répondre sous un commentaire — son argument est un `parentId` ;
- retirer un like jamais posé, au niveau commentaire et au niveau publication —
  l'argument est l'id du contenu, et le geste n'a aucun effet ;
- l'accusé du retrait socket — qui ne garde rien, par décision, mais distingue
  deux mondes.

### La règle que je m'applique

**Une énumération d'appelants répond à « quels sites appellent cette garde ? ».
Ce n'est pas la question.** La question est **« quels sont tous les gestes dont ce
contenu est l'ARGUMENT ? »** — et elle se répond en listant les ROUTES et les
ÉVÉNEMENTS qui prennent son identifiant en paramètre, pas en suivant les appels
d'une fonction.

Concrètement, avant de déclarer une famille de portes fermée :

1. `grep` des routes et des événements dont le type de paramètre porte l'id du
   contenu (`commentId`, `postId`, `parentId`) — c'est une liste finie, lisible,
   et elle ne dépend d'aucun appel ;
2. pour chacun, demander ce qu'il REND à l'appelant, pas seulement ce qu'il
   autorise. Un geste qui « ne fait rien » rend quand même une réponse, et une
   réponse est un canal ;
3. ne pas écrire « que seuls les chemins X et Y interrogent » sans avoir fait (1).
   J'ai écrit cette phrase dans un commit ; l'audit a trouvé le troisième chemin
   le jour même.

### Le corollaire sur les exemptions

Une exemption décidée par le porteur — ici « retirer SA réaction reste permis » —
**porte sur un geste, pas sur une porte**. Le geste est « défaire ce que j'ai
posé » ; la porte, elle, répond aussi quand il n'y a rien à défaire, et dans ce
cas l'exemption ne protège rien.

> Devant une exemption, demander : **ce geste a-t-il une branche où il ne fait
> rien ?** Si oui, cette branche n'est pas exemptée — elle n'a pas de sujet à
> protéger, et elle répond quand même.

Mesuré sur ce lot : les deux chemins de retrait rendaient `likeCount` et
`reactionSummary` d'un contenu caché, et l'un des deux diffusait un événement
nommant le lecteur. Le jumeau au niveau publication avait déjà écrit la moitié de
la réponse — « rien retiré ⇒ rien annoncé » — sans en tirer que ce n'est pas non
plus une **réponse**.

### Et la troisième fois, c'est la forme qui compte

Trois fois sur ce chantier, l'audit n'a pas trouvé d'erreur dans ce que j'avais
écrit, mais **la question suivante — celle que j'avais cessé de poser parce que
mes témoins étaient verts.** Des témoins verts attestent que le code fait ce que
le témoin décrit. Ils n'attestent jamais que le témoin décrit tout ce qu'il
fallait décrire, et c'est pour cela qu'un audit adversarial n'est pas une
relecture.
