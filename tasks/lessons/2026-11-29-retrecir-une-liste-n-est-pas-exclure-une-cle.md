## Rétrécir une LISTE n'est pas EXCLURE une clé

**Date** : 2026-11-29 · **Lot** : #20855 · **Trouvé par** : l'audit adversarial,
sur la première rédaction du lot

### Le cas

Pour sortir un invité au lien échu de l'audience d'une édition, j'ai composé
l'adresse **sans sa room personnelle**. Vert, prouvé par mutation, cohérent.

Et inefficace dans le cas dominant : `conversationAudienceRooms` amorce
TOUJOURS l'adresse avec `ROOMS.conversation(id)`, et la jonction de cette room
ne regarde pas les liens. **L'invité qui avait le fil ouvert recevait le texte
exactement comme avant.** Je n'avais fermé que celui qui avait quitté l'écran —
c'est-à-dire le cas le moins probable des deux.

Et la même charge avait une troisième sortie que les rooms ne gardent pas du
tout : la file hors ligne, par CLÉ, son entrée vivant 48 h.

### La distinction, et pourquoi elle est facile à rater

| opération | ce qu'elle atteint |
|---|---|
| retirer de la LISTE des adresses | les rooms que **je** compose |
| EXCLURE une clé (`except`) | toute room de la chaîne, **y compris celles que je n'ai pas composées** |

Une liste d'adresses est un ensemble que l'on croit exhaustif parce qu'on vient
de l'écrire. Elle ne l'est pas : un maillon en amont (ici l'amorce de la room de
conversation) et un canal en aval (ici la file) ajoutent des destinataires que
la liste ne nomme pas.

> **Devant un correctif qui RÉTRÉCIT une audience, demander : qui ADRESSE encore
> cette personne par un chemin que ma liste ne nomme pas ?** La réponse se
> cherche dans ce qui AMORCE l'adresse et dans ce qui la CONSOMME, pas dans la
> composition.

### Le plus coûteux : le mécanisme juste était cité dans mon propre diff

Le fichier que je modifiais portait, dix lignes au-dessus, la phrase qui donne
la réponse :

> « `readership` exclut par NOM DE ROOM, donc la room personnelle d'un lecteur
> bloqué ou sous plancher sort de la MÊME diffusion. »

Je l'avais écrite — au lot précédent — pour justifier qu'ÉLARGIR l'audience
était sûr. Elle décrivait aussi l'instrument du RÉTRÉCISSEMENT, et je ne l'ai
pas vue parce que je l'avais rangée sous « pourquoi élargir ne fuit pas ».

> **Une phrase qu'on a écrite pour répondre à une question ne se relit pas quand
> la question change.** Elle est lue comme une conclusion déjà prise, pas comme
> un fait disponible. C'est la cousine de « une note qui justifie de ne pas
> faire scelle la question qu'elle ne pose pas » — ici la note est JUSTE, et
> c'est son rangement qui aveugle.

### La forme qui ferme tout d'un coup

Faire rendre à la loi d'audience son **COMPLÉMENT** (`excludedKeys`), dans la
forme que les mécanismes existants consomment déjà. Une seule valeur ferme les
trois sorties, et un quatrième canal qui apparaîtra la trouvera prête.

**Et l'union vit dans la loi, pas aux sites.** Ma première réparation la
recopiait aux trois transports ; c'est le gate de taille qui a refusé la
troisième copie, pour la seconde fois en deux lots sur ce même module.
