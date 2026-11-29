## Une audience plus LARGE quand la loi est plus RESTRICTIVE — la forme qui échappe à la recette (#20846)

**Trouvé le** : 2026-11-28, en livrant #20846 (`message:translation`).

### La forme

Un site qui sert un contenu sous une loi d'admission a souvent DEUX branches :
le court-circuit « tout le monde peut lire » et la branche restreinte « voici
les lecteurs admis ». Quand la seconde reçoit un correctif de PORTÉE — adresser
les rooms personnelles pour atteindre un lecteur qui a quitté la room du fil —
et que la première ne le reçoit pas, on obtient :

> **le cas RARE est mieux servi que le cas NOMINAL.**

Sur #20846 : un lecteur revenu sur la liste recevait la traduction d'un message
dans une conversation **avec** un invité sans historique (branche restreinte,
corrigée), et pas dans une conversation **sans** (branche de room, oubliée).

### Pourquoi la recette ne l'attrape pas

Parce qu'on reproduit le cas que l'issue DÉCRIT. Une issue d'admission décrit le
cas gardé — l'invité tardif, le banni, le lien échu — donc c'est lui qu'on met
en scène. On voit le contenu arriver, et on conclut sur le chemin entier. **Le
cas nominal n'est jamais celui qu'on va voir : il est celui qu'on suppose
couvert par le cas gardé**, alors qu'il passe par une autre branche, écrite plus
tôt, et que personne n'a eu de raison de rouvrir.

### La question à poser

Devant un correctif de portée d'audience, ne pas demander « la loi est-elle
juste ? » mais :

> **« combien de branches cette émission a-t-elle, et laquelle vient de
> changer ? »** — puis, pour chaque autre : *qui l'emprunte, et est-ce le cas
> ordinaire ?*

Un court-circuit de performance ou de simplicité (`{kind:'room'}`,
`if (rien à exclure) diffuse à tous`) est, par construction, le chemin le plus
fréquenté ET le moins relu : il a l'air trivial.

### Le corollaire sur les témoins

Les trois témoins qui gelaient ce défaut assertaient l'ÉGALITÉ de l'adresse à
`ROOMS.conversation(id)`. Ils croyaient garder la loi (« la room entière est
servie ») et gelaient la PORTÉE (« rien d'autre n'est servi ») — une affirmation
que le verdict de la loi ne fait pas.

> **Une assertion d'égalité sur une adresse de diffusion gèle la portée.** La
> propriété qu'on veut est presque toujours l'APPARTENANCE : *ce lecteur est-il
> dans l'audience ?*, qui tombe si on le perd et ne rougit pas si on élargit.

### Le second corollaire : un compteur peut se périmer sans changer d'une ligne

`connectedSocketsIn` sommait les tailles des rooms adressées, et son
doc-comment justifiait correctement cette somme — les rooms personnelles sont
DISJOINTES par lecteur. Élargir l'adresse a rendu la justification fausse (une
socket restée dans le fil est dans deux des rooms adressées) sans toucher au
compteur.

> **Élargir une audience peut invalider la mesure de cette audience.** Et la
> dérive est dans le sens FLATTEUR : la somme aurait annoncé qu'on sert plus de
> monde en corrigeant une portée. Un lot qui change une topologie d'adresses
> relit ce qui la MESURE, pas seulement ce qui l'émet.
