## Une zone libre bornée à la dernière puce n'est pas libre, et une borne que j'invente se dit

**Date** : 2026-12-24 · **Issues** : #26334, #26338

### Le fait

Le porteur demandait des puces de durée « et une zone libre ». J'ai limité la
zone libre à un an, la valeur de la dernière puce. Sa réponse : « dans autre
durée il faut porter la limite à 5 ans et non 1 an ! »

### Pourquoi

Aucune contrainte ne demandait un an. Je l'ai repris de la liste des puces, par
symétrie, et je l'ai écrit dans la planche, l'issue, le code et ses témoins comme
s'il venait de la demande. Il n'était nulle part présenté comme un choix : le
porteur l'a découvert en lisant « 1 an maximum » sur une vue d'erreur.

Une zone libre existe pour ce que les puces ne couvrent pas. La borner à leur
dernière valeur lui retire la moitié de son utilité.

> **Toute borne qui ne vient ni de la demande ni d'une contrainte mesurée se
> présente comme un choix**, avec sa raison, au moment de la proposition. Et
> dans le doute elle se prend large : l'élargir après coup oblige à reprendre le
> contrat, les vecteurs et quatre produits.

Un détail que la nouvelle borne a découvert : un minuteur en mémoire déborde
au-delà de 2 147 483 647 ms, soit 24 jours, et part aussitôt. Une durée longue ne
s'arme jamais directement, elle se relit.
