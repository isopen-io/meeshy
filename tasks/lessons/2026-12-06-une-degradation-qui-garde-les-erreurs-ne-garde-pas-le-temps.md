## Une dégradation qui garde les ERREURS ne garde pas le TEMPS (cycle 240, #21946)

**2026-12-06.**

Le cycle 240 a porté la fenêtre des budgets Socket.IO dans Redis avec une
architecture à deux couches, dont toute la raison d'être est qu'un magasin
indisponible ne retire pas le plafond. L'argument était écrit, motivé, et
opposé explicitement au fail-open du budget jumeau :

> « Un fail-open pur échangerait "le plafond est celui du processus" contre "il
> n'y a plus aucun plafond", **au moment précis où la passerelle est déjà
> fragile**. »

La dégradation couvrait un Redis **MORT** : il rejette tout de suite
(`enableOfflineQueue: false`, `maxRetriesPerRequest: 1`), le `catch` rend `null`,
la couche locale tient. Elle ne couvrait pas un Redis **VIVANT ET NON RÉACTIF** —
fsync d'AOF, réécriture, `KEYS` d'un voisin, swap. La connexion reste écrivable,
la commande part, et rien ne la rappelle : aucun `commandTimeout`, aucune
échéance.

Mesuré sous `DEBUG SLEEP 3` : **2 852 ms sur un seul débit**, sur des chemins
qui en font quinze à vingt-cinq sérialisés (`CALL_ICE_CANDIDATE`, 150/5 s).

### La règle

> **Une unité qui déclare se dégrader doit nommer CE QU'ELLE DÉGRADE.** « Le
> magasin est en panne » et « le magasin ne répond pas » sont deux états
> distincts, et seul le premier se signale. Le second ressemble à un succès
> lent, et un `try/catch` ne l'attrape jamais.

La question à poser à toute dégradation n'est donc pas « attrape-t-elle les
erreurs ? » mais **« que fait-elle d'un collaborateur qui ne répond NI oui NI
non ? »** — et elle se répond par une mesure, pas par une lecture : on bloque le
collaborateur et on chronomètre.

### Deux pièges dans la correction

- **`Promise.race` n'annule rien.** La promesse perdante continue et se règle
  plus tard, sans observateur ; un rejet sans écouteur **termine le processus**
  sous Node 22. Le `.catch` sur la perdante est la moitié obligatoire de
  l'échéance (leçon 230, rejouée dans un lot qui n'avait rien à voir avec elle).
- **Renoncer n'empêche pas le collaborateur d'agir.** Le jeton peut être compté
  après l'échéance. Il faut donc choisir le sens de l'ignorance : ici
  « non compté » est le sens SÛR, parce qu'un rendu qui saute est une perte
  bornée là où un rendu en trop dérape au-dessus du plafond.

### Le discriminant qui aurait dû alerter plus tôt

Le lot remplaçait une lecture de `Map` (zéro I/O, O(1)) par un aller-retour
réseau, **sur chaque événement Socket.IO**. Ce seul fait — un chemin chaud qui
gagne une I/O synchrone — suffit à exiger une borne de temps, avant même de
savoir si le collaborateur peut être lent.

Et l'avertissement était écrit dans le dépôt : le commentaire de
`CALL_ICE_CANDIDATE` raconte un incident de production, « call killed 382 ms
after connecting ». **Le budget le plus sensible à la latence était celui qui
gagnait le plus d'allers-retours, et son commentaire le disait.**
