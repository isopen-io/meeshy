## Un singleton de module partagé par tous les fichiers d'un processus de test perd ce qu'un voisin VIDE (2026-12-12, #22835)

`dev` était rouge sur **un** témoin, dans une suite de 40 467 : « AdminEntityList
> seule la colonne primaire porte un lien », 0 lien trouvé. Aucune ligne des
fichiers en cause n'avait bougé depuis la veille, et le témoin passait en
isolation — dix fois de suite.

Le chemin du défaut, de bout en bout :

1. le harnais d'administration pose la matrice du lecteur par
   `appQueryClient.setQueryData(['admin','permissions'], identité)` ;
2. `appQueryClient` s'abonne à `sessionStore` et **vide tout le cache** dès que
   l'identité de session change (c'est la garde D-6 contre le compte suivant
   sur le même navigateur — juste, et sans rapport avec les témoins) ;
3. les deux magasins sont des **singletons de MODULE**, donc partagés par tous
   les fichiers d'un même processus `bun test` ;
4. un voisin qui établit ou quitte une session — **y compris par un travail
   asynchrone qui atterrit APRÈS la fin de son fichier** — retire la matrice du
   témoin en cours ;
5. la portée retombe fermée, et un lien d'entité se rend en `<span>` : le
   composant est fail-closed, donc il ne lève pas, il MENT moins.

Mesuré : un seul `establishGuest` suffit à rendre
`getQueryData(ADMIN_PERMISSIONS_QUERY_KEY)` indéfini.

> **La question à poser à un témoin instable n'est pas « qu'est-ce qui est
> lent ? » mais « quelle ressource de PROCESSUS mon témoin suppose-t-il à
> lui ? »** — un cache de module, un magasin zustand, un prototype, un global.
> Et la réponse ne se trouve pas dans le fichier du témoin : elle se trouve
> dans ce qu'un voisin a le DROIT d'écrire.

**Et le témoin qui l'attrape doit faire paraître sa rangée APRÈS le vidage.**
Un lecteur déjà monté garde la dernière valeur de son observateur, donc son
lien tient : la première rédaction du témoin passait au vert des deux côtés de
la mutation. Celui qui tombe est le sous-arbre monté ENSUITE — un observateur
neuf qui relit un cache vide. C'est la forme la plus coûteuse de témoin
instable : le symptôme n'apparaît que sur la moitié du rendu qui arrive en
retard.

**Le remède n'est pas de deviner le voisin.** Il n'a pas été identifié, et ça
n'importe pas : la matrice servie à un témoin est un FAIT du témoin, qu'aucun
voisin ne doit pouvoir retirer. Elle se pose donc en deux endroits dont **un
seul survit au vidage** — la donnée, et les DÉFAUTS de la clé, qui vivent sur
le client et non dans le cache (`QueryClient.clear()` ne vide que les deux
caches). Un vidage venu d'ailleurs devient alors sans effet : la requête se
recrée AVEC sa donnée, synchroniquement, au rendu suivant.

> Fermer la porte pour tous coûte moins cher que trouver celui qui est passé
> par là — et ça tient pour le prochain.
