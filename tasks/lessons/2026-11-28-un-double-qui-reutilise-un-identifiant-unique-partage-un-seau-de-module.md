## Un double qui réutilise un identifiant que la production rend UNIQUE partage un seau de module, et la suite devient dépendante de l'ORDRE (#20826)

### Le fait

Le dernier témoin d'un fichier de sept échouait **en suite complète** et passait
**sous `-t`**. Son assertion portait sur l'état d'une carte que la première
authentification du témoin devait remplir ; elle était vide.

Cause : `handleManualAuthentication` limite les tentatives par **adresse
attestée**, et retombe sur `socket.id` quand le handshake n'en porte pas — ce
qui est le cas de **tout double**. Le limiteur est un **singleton de module**.
Réutiliser `'socket-123'` d'un témoin à l'autre fait donc partager UN seau de
10/min : au cinquième témoin, l'authentification est refusée en
`RATE_LIMIT_EXCEEDED`, et les cartes restent vides pour une raison qui n'a aucun
rapport avec le sujet du témoin.

### Pourquoi c'est le pire symptôme de sa famille

**Un témoin qui passe seul et échoue en suite ne nomme pas sa cause.** On
cherche d'abord dans le code qu'on vient d'écrire — c'est le suspect naturel —
et le code qu'on vient d'écrire est innocent. Ici la garde sous test
fonctionnait parfaitement ; c'est la PREMIÈRE authentification du témoin, celle
qui n'est pas le sujet, qui était refusée.

### La règle

> **Un double reproduit l'UNICITÉ de ce que la production rend unique.**

Un `socket.id` est unique en production : le faire constant dans un harnais
crée un partage qui n'existe nulle part ailleurs. Même chose d'un identifiant de
requête, d'une clé de session, d'un `clientMessageId`.

Et la question à poser devant un échec dépendant de l'ordre :

> **Quel état de MODULE mes témoins partagent-ils ?**

Limiteur de débit, cache de processus, mémoïsation, pool de connexions, registre
de sockets, seau de débit — tous survivent à `beforeEach`, qui ne borne que ce
que le témoin construit lui-même.

### La parenté

Même famille que « un cache PARTAGÉ rend muet le cas d'erreur d'un témoin qui
ITÈRE » (#20429, cycle 221), avec l'état partagé **entre témoins** au lieu
d'entre itérations — et la variante est plus discrète, parce qu'un `beforeEach`
qui recrée les doubles donne l'impression d'avoir isolé le témoin.
