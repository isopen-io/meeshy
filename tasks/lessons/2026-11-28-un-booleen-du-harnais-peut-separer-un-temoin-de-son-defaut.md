## Un booléen du harnais peut séparer un témoin de son défaut

**Date** : 2026-11-28 · **Lot** : #20825 · **Trouvé par** : l'audit adversarial,
sur du code que le lot venait d'écrire

### Le cas

Le lot faisait taire `conversation:unread-updated` quand le compteur de non-lus
n'est pas prouvé. Quinze lignes sous cette garde, **dans la même fonction, vers
la même room**, la copie de l'ACTEUR de `read-status:updated` partait sans
condition :

```ts
const actorPayload: ReadStatusUpdatedEventData = { ...peerPayload, ...actorReadSync };
io.to(ROOMS.user(personalRoomKey)).emit(SERVER_EVENTS.READ_STATUS_UPDATED, actorPayload);
```

`actorReadSync` **EST** `{ lastReadAt, unreadCount }` — le même compteur. iOS
l'applique par deux puits, dont celui qui recalcule la pastille d'icône d'app, et
sa garde (`lastReadAt` ET `unreadCount` présents) est REMPLIE dans le cas non
prouvé : les deux lectures du `Promise.all` sont indépendantes, le curseur
réussit, seul le comptage tombe.

### Ce qui rend le cas instructif : le témoin ne POUVAIT pas le voir

Le harnais du lot posait `shouldShowReadReceipts: false`. Avec ce booléen, la
fonction prend sa sortie anticipée et **le second canal n'existe pas**. La seule
différence entre le témoin du lot et celui de l'audit est cette valeur.

> **Un harnais choisit un CHEMIN, pas seulement des données.** Un booléen de
> préférence, un drapeau de feature, un rôle, un mode E2EE, une branche
> « anonyme » : chacun peut retirer du programme la moitié que le témoin
> prétend garder — et le témoin reste vert, parce qu'il a bien gardé ce qu'il
> voyait.

La question à poser à un harnais : **quelles branches de la fonction mes
valeurs par défaut ÉTEIGNENT ?** Elle se répond en lisant les sorties
anticipées de la fonction, pas en relisant le témoin.

### La question qui aurait trouvé le défaut sans l'audit

Le lot avait **lu** le doc-comment de `sync` — « il est étalé tel quel dans le
payload de l'acteur, et tout champ qu'on y ajoute part sur le fil » — et rangé
son verdict À CÔTÉ, précisément pour ne rien ajouter sur le fil. La précaution
était juste et elle a détourné l'attention :

> La question n'était pas *« qu'est-ce que j'AJOUTE à cette charge ? »* mais
> **« la valeur qui est DÉJÀ dedans est-elle encore vraie ? »**

C'est la leçon 275 / cycle 125 (« une protection se mesure sur tout ce que la
charge TRANSPORTE ») avec une inversion qui la rend plus discrète : d'habitude
on oublie un champ VOISIN ; ici le champ était le MÊME, dans une charge
voisine, et c'est le doc-comment qui l'escortait qui a fait regarder ailleurs.

### Le corollaire de forme, et il est bon marché

La réparation tient en une ligne, et elle garde les DEUX canaux :

```ts
const actorReadSync = actorRead?.unreadProven ? actorRead.sync : undefined;
```

Parce que la valeur gardée est celle d'où tout dérive. **Devant un correctif
qui pose une garde par canal, chercher la VALEUR dont les canaux dérivent** :
garder la source ferme les canaux qu'on n'a pas énumérés — y compris celui
qu'on ne connaît pas encore.

Attention toutefois à ce que la source gouverne AILLEURS : ici `exceptRooms`
suivait la même valeur, si bien que retirer la copie personnelle fait cesser
l'exclusion — l'acteur reçoit la version de pair au lieu de ne rien recevoir.
C'était le bon comportement, mais il fallait le vérifier, pas l'espérer.
