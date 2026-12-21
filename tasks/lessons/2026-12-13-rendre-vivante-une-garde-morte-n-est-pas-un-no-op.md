## Rendre vivante une garde MORTE n'est pas un no-op : c'est poser une décision que personne n'a prise (2026-12-13, #23599)

`ConversationViewingHandler.retractViewingForDepartedMember` éteint l'état
serveur quand un compte cesse d'être membre d'une conversation. Depuis #16654
elle portait, entre ses mutations et sa diffusion :

```ts
socketIds.forEach(socketId => this.untrack(socketId, [conversationId]));
if (this.isHere(userId, conversationId)) return;
this.broadcast(SERVER_EVENTS.VIEWING_STOP, …);
```

**Ce `if` était VACUEMENT FAUX.** `socketIds` est l'ensemble EXACT des sockets
locales de ce compte qui regardaient ce fil ; la ligne du dessus venait de les
retirer toutes ; `isHere` ne lisait que la carte d'instance. Il ne pouvait que
répondre « non », et la diffusion partait TOUJOURS.

Un lot a fait de `isHere` une lecture de GRAPPE — légitimement, c'était son
objet. La ligne a dit « oui » pour la première fois de sa vie : un appareil
distant du même compte tenant encore l'écran ouvert **supprimait l'extinction**.
L'extinction d'un NON-MEMBRE redevenait COOPÉRATIVE, c'est-à-dire exactement ce
que #16654 était venu supprimer — son commentaire, dix lignes plus haut, dit
« sans aucune coopération de personne ».

> **Avant d'étendre la portée d'une lecture, demander ce que son site d'appel
> ferait de la réponse qu'elle ne pouvait pas rendre.** Une garde morte ne
> ressemble pas à une décision à prendre : elle ressemble à du code qui marche —
> et son auteur avait raison de l'écrire, puisqu'elle était juste pour la
> question qu'il posait.

### Comment la trouver

Le relevé n'est pas « qui appelle cette fonction ? » mais **« quelles réponses
chacun de ses appelants pouvait-il recevoir AVANT, et lesquelles peut-il
recevoir MAINTENANT ? »**. Un appelant dont l'ensemble des réponses possibles
GRANDIT hérite d'une branche que personne n'a instruite, et le compilateur ne
voit rien : la signature n'a pas changé.

### Et la distinction que le lot avait manquée

Deux sites lisaient la même fonction pour deux questions différentes :

| le geste | la question | un autre appareil qui regarde |
|---|---|---|
| fermeture d'écran | « ce COMPTE regarde-t-il encore ? » | rend « oui » — la présence est un signal par UTILISATEUR |
| fin d'appartenance | « ce compte a-t-il le DROIT d'être ici ? » | n'y change RIEN — c'est la raison d'éteindre |

Une fonction nommée `isHere` répond à la première. Le second site l'appelait
parce que sa réponse, morte, était celle qu'il voulait. **Deux sites qui
appellent la même garde ne posent pas forcément la même question** ; tant que la
garde est inerte, rien ne les distingue.
