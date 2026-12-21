## Un ACCUSÉ est la réponse du transport, pas une autre façon d'envoyer — et une doublure qui en fait une seconde PORTE perd ce qui vient d'y passer (2026-12-19, #24774)

#24461 a fait de la livraison d'une description SDP un envoi **avec accusé** :
`deliverDescription()` appelle `transport.request(call:signal, …, 3 s)` là où
l'offre partait avant sur un `emit` nu. Côté produit, rien ne change — la
passerelle relaie `call:signal` dans les deux cas (`CallEventsHandler`), et
l'accusé ne fait que dire si le pair avait encore une socket.

Côté DOUBLURE, tout change. Le bouchon de socket des fixtures avait deux
portes vers le pair armé, et elles ne livraient pas la même chose :

```ts
emit:         (event, payload) => void peer()?.then((armed) => armed.emitted(event, payload)),
emitWithAck:  (event, payload) => { … void peer()?.then((armed) => armed.controlled(event, payload)); … },
```

`emitted()` traite `call:signal` et fait répondre le pair ; `controlled()` ne
connaît QUE les trois événements de contrôle et **jette silencieusement tout le
reste**. L'offre de l'appelant a donc changé de porte sans que personne
l'écrive, et est partie dans le vide.

### Ce que la panne a coûté, et pourquoi elle est restée invisible une nuit

Les candidats ICE, eux, n'ont pas changé de porte. Le pair les recevait donc
toujours — et les refusait, puisqu'il n'avait aucune description distante :

```
pc1 setLocalDescription implicit → signaling=have-local-offer
pc2 addIceCandidate THROW … The remote description was null
SCREEN outgoing   (« Sonnerie… », indéfiniment)
```

**Les QUATRE tranches de gardes navigateur d'appel sont tombées d'un coup**, sur
la même racine — « l'appel se connecte au pair » — puis en cascade : 6 + 41 + 27
+ 33 invariants rompus. Aucune ne nommait le signalement ; toutes nommaient ce
qu'elles cherchaient après la connexion (`[data-call-captions]`,
`[data-call-screen-share]`, `[data-call-quality]`, `[data-call-control="react"]`).
Quatre jobs rouges, zéro indice, et chacun ressemblait à une régression
d'interface dans sa propre famille.

Et **aucun témoin `bun test` ne rougissait** : la suite du moteur appelle
`deliverDescription` avec son propre transport de doublure, et la suite du pair
appelle `created.emitted(...)` / `created.controlled(...)` **à la main**. Les
deux moitiés étaient justes ; c'est le CÂBLAGE entre elles qui était faux, et
personne ne le mesurait. Le seul endroit où la régression existait est le seul
endroit qu'aucun témoin ne traversait.

### La règle

> **Un transport qui offre deux façons d'envoyer ne doit avoir qu'une façon de
> LIVRER.** Une doublure qui dédouble la porte selon que l'appelant a demandé un
> accusé ou non encode, dans le bouchon, une distinction que le serveur ne fait
> pas — et elle se réveille le jour, parfois des mois plus tard, où un appelant
> change de porte pour une raison qui n'a rien à voir (ici : borner l'attente à
> 3 s).

Le correctif n'est donc pas d'ajouter `call:signal` à `controlled()` : c'est de
supprimer `controlled()`. `emitted()` est l'unique porte, et `emitWithAck`
calcule son accusé **puis livre par elle**, exactement comme `emit`.

> **Et la différence entre les deux correctifs n'est pas de style.** Le premier
> correctif livré (`c6248b0e6`, #24463) a nommé `call:signal` dans le chemin
> accusé. L'appel se reconnecte, les quatre jobs repassent au vert — et le piège
> reste armé pour le prochain envoi qui change de verbe. **Un correctif qui
> nomme l'instance referme le trou ; seul celui qui supprime la seconde porte
> referme la CLASSE** (#24790). Devant un défaut de ce genre, la question n'est
> pas « cet événement passe-t-il ? » mais « que se passe-t-il pour celui que je
> n'ai pas nommé ? ».

Et le témoin qui garde la classe ne nomme **aucun** événement comme spécial : il
envoie la même charge par les DEUX portes, famille par famille, et c'est
l'ÉCART qui le fait rougir. Une liste d'événements serait à tenir à jour ; une
égalité, non.

### Les deux questions à poser

1. **À un lot qui change de VERBE de transport** (un `emit` qui devient un
   `request`, un `fetch` qui devient un `fetch` avec accusé, un appel direct qui
   passe par une file) : *la doublure traite-t-elle le nouveau verbe comme
   l'ancien ?* Le produit, lui, ne verra rien — c'est le test qui perdra la
   charge, et il la perdra en silence.
2. **À une doublure qui porte deux entrées pour un même émetteur** : *qu'est-ce
   qui arrive à un événement livré par la mauvaise ?* Si la réponse est « il est
   ignoré », la doublure a un piège armé. Une entrée qui ignore ce qu'elle ne
   reconnaît pas doit soit tout reconnaître, soit ne pas exister.

### Parenté

C'est la forme du cycle 122 (« qui AFFICHE ce que le résolveur élit ? ») déplacée
du rendu vers le transport : un correctif dont la valeur n'atteint aucun lecteur
n'a corrigé personne ; ici, une charge dont la livraison n'atteint aucun pair
n'a envoyé personne. Et c'est la leçon #21126 (*une suite sautée est VERTE*) vue
d'un autre angle : **une charge jetée est indiscernable d'une charge jamais
envoyée**, et le silence a encore la forme d'une autorisation.
