## Une garde enroulée autour d'un ARGUMENT appartient à l'appelant — et elle a l'air d'appartenir à la fonction

**Date** : 2026-11-29 · **Lot** : #20897, moitié MENTIONS · **Mesure** : relevé des quatre transports d'édition

`emitMentionCreated` est le site UNIQUE de l'éventail `mention:created`, écrit comme tel, avec un doc-comment qui dit pourquoi : « un point d'appel unique, plutôt que quatre blocs qu'un cinquième transport aurait la même occasion de ne pas recopier ». Et la garde de la DEMANDE DE MESSAGE EN ATTENTE (#14107, #17074) n'y était pas. Elle était à **un** de ses quatre appelants, sous cette forme :

```ts
newlyMentionedUserIds: await withoutPendingMessageRequests(this.prisma, message.conversationId, editedMentions.newlyMentionedUserIds),
```

Le `grep` qui cherche la garde la trouve, et il la trouve **chez le transport socket**, celui que deux doc-comments du dépôt nomment « primaire ». Trois routes REST passaient l'argument nu — dont `PUT /messages/:messageId`, que le dépôt nomme lui-même « la route que le client iOS emploie réellement pour éditer ». La garde que #17074 avait posée sur la notification était donc re-perdue sur le canal socket, pour les trois quarts de ses chemins.

**Ce qui rend cette forme plus trompeuse qu'une garde simplement absente.** Une garde manquante se voit : on lit la fonction, elle n'y est pas. Une garde enroulée autour d'un argument se lit comme une propriété de l'appel — elle est dans la même expression, sur la même ligne que le paramètre qu'elle protège — alors qu'elle est une propriété de l'APPELANT. Et elle est invisible des deux côtés : la fonction ne sait pas qu'elle a été appliquée (son paramètre a le même type, gardé ou nu), et les autres appelants ne voient pas qu'il faudrait l'appliquer. Le dépôt connaissait déjà la règle — « une règle qui doit être retapée à chaque site est une règle qu'un site finira par ne pas avoir » (`editedAudience.ts`) ; ce qui manquait est que **retaper un ARGUMENT compte comme retaper la règle**, et que ça n'en a pas l'air.

> Devant une garde par destinataire, ne pas demander « est-elle écrite ? » mais **« est-elle écrite À L'INTÉRIEUR de ce que tous les transports traversent ? »**. Si elle décore un argument au site d'appel, elle n'est posée que là, quel que soit le nombre de doc-comments qui présentent ce site comme unique.

Et la réparation ne consiste pas à l'ajouter aux trois autres : elle consiste à la **déplacer dans l'éventail** et à rendre impossible de l'oublier — `prisma` devient un paramètre REQUIS, donc un cinquième transport ne compile pas sans lui. C'est la distinction que `fileReaderAdmission` tient pour ses propres appelants (gardé par le TYPE, ou gardé par un TÉMOIN) : quand elle peut tomber du côté du type, il n'y a plus de liste de sites à tenir à jour — et c'est précisément une liste de sites qui avait laissé passer celui-ci.

**Corollaire sur la façon de trouver ce défaut.** Il ne s'est pas montré en lisant `emitMentionCreated`, ni en lisant ses appelants un par un. Il s'est montré en **mettant les deux puits de la même charge côte à côte** : la notification et le socket portent la même chaîne vers le même destinataire nommé, donc leurs jeux de gardes DOIVENT coïncider, et chaque ligne où ils diffèrent est soit un défaut, soit une décision à écrire. Des six lignes du tableau, deux étaient des défauts (la demande en attente, la mort du lien) et deux des décisions produit — ce qui n'était lisible qu'une fois le tableau posé. **Deux sorties d'une même charge se relisent en VIS-À-VIS, jamais séparément** : c'est la forme du cycle 123 (« que transporte-t-il à côté de ce qu'il affiche ? ») appliquée non pas aux champs d'une charge, mais aux canaux qui la portent.
