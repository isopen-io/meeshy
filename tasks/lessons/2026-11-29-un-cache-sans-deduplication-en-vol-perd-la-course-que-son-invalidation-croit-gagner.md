## Un cache sans déduplication EN VOL perd la course que son invalidation croit gagner (2026-11-29, #21008)

**2026-11-29 · #21008 · `services/gateway/src/services/preferences/privacy-cache.ts`**

### La leçon

Un cache mémoire qui lit la base sur un miss a **trois** états, pas deux :
*chaud*, *froid*, et **en vol**. Le troisième n'existe dans aucune structure tant
qu'on ne l'a pas nommé — et deux défauts vivent exactement là, dont un que
personne ne cherchait :

1. **K appels concurrents pour la même clé paient K lectures** (*cache
   stampede*). Invisible aux témoins de valeur : chaque appel rend la bonne
   réponse.
2. **Une invalidation ne peut pas gagner contre une lecture déjà partie.** La
   purge vide le cache ; la lecture d'avant y remet sa valeur périmée APRÈS, pour
   toute la durée du TTL.

Le second est le plus coûteux, parce qu'il annule la raison d'être du mécanisme :
ce module existe pour qu'« un utilisateur qui coupe ses accusés de lecture soit
obéi tout de suite », et son en-tête raconte les cinq minutes de diffusion non
consentie que c'était avant. La race les rendait, par une fenêtre plus courte,
à chaque écriture concurrente d'une lecture.

> **La question à poser à tout cache invalidable n'est pas « la purge
> atteint-elle toutes les copies ? » mais « que fait la purge d'une lecture
> PARTIE AVANT elle ? »** La première est une question d'inventaire, et c'est
> celle que le module avait déjà instruite (six copies, un seul point d'entrée).
> La seconde est une question d'ORDRE, et aucun inventaire ne la rend.

### Les trois formes de la réparation, et pourquoi la troisième n'avait pas de témoin

- **Retrait synchrone dans les DEUX issues.** Un `.finally` sur une chaîne
  détachée laisse un appelant voir l'entrée d'une lecture déjà rejetée : la panne
  est mémorisée et servie à tous les suivants.
- **Borne de TAILLE, pas de TTL.** L'entrée se retire d'elle-même, donc une
  expiration n'a rien à rattraper qu'un règlement ; elle crée en revanche un état
  « en vol mais expiré » dont la suppression ne se distingue plus de celle d'une
  entrée NEUVE pour la même clé.
- **Le retrait compare l'IDENTITÉ de la promesse.** Une entrée évincée ou
  abandonnée puis reconstituée par un autre appelant ne doit pas être retirée par
  la nôtre.

La troisième a d'abord été écrite **sans témoin**, et la mutation qui l'enlève
est restée VERTE. La raison est structurelle : il faut **trois** appelants pour
l'observer — un qui est abandonné, un qui le remplace, un qui arrive après le
règlement du premier. Deux appelants ne suffisent pas, parce que le second a déjà
sa promesse en main et ne relit plus la carte.

> **Une garde dont l'effet n'apparaît qu'au TROISIÈME acteur n'a pas de témoin
> tant qu'on raisonne à deux.** Devant une garde qui protège une STRUCTURE
> PARTAGÉE (et non une valeur), compter les acteurs nécessaires à l'observer
> avant de conclure que la mutation « ne change rien ».

### Et le corollaire de MÉTHODE, qui a failli faire passer tout le lot au vert

Deux de mes propres témoins mesuraient un volume que le harnais avait réduit à
un, **en passant au VERT** :

- un nouveau `describe` de PREMIER niveau n'hérite d'aucun crochet du bloc
  voisin : le cache de valeurs survivait d'un témoin au suivant, et trois témoins
  de jointure mesuraient un chemin **sans miss** ;
- `oid()` TRONQUE son empreinte à 24 caractères hexadécimaux, et la graine du
  fichier en faisait déjà exactement 24 : trois conversations n'en étaient
  qu'une, et la mesure « 1 lecture pour K conversations » aurait rendu *1* quelle
  que soit l'implémentation.

> **Un témoin de VOLUME dont le harnais réduit le volume ne mesure plus rien.**
> Il ne tombe pas : il atteste. La parade est de le faire tomber d'abord — la
> mutation qui enlève le mécanisme doit le rendre ROUGE, sinon ce n'est pas le
> mécanisme qu'il regarde.
