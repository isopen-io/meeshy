## Une loi RECOPIÉE perd les décisions de ses VOISINS (#20857)

### Le fait

Un site unique portait la composition « adresse de diffusion + ensemble des
lecteurs à taire », déclarée telle : *« composée UNE fois »*, quatre appelants,
et la phrase *« un quatrième transport reçoit la règle, pas sa recette »*.

Un lot en a recopié les cinq lignes plutôt que de l'appeler — par inadvertance,
et sans aucune divergence immédiate : la copie était **exacte**.

**Et c'est la copie qui a produit une fuite**, mesurée par l'audit : la décision
de sûreté d'un lot frère — *« un message protégé n'élargit pas »* — vivait chez
l'**appelant** du site unique, pas dans le site unique lui-même. Elle était donc
**invisible depuis la copie**. Le lot a élargi l'audience d'un canal portant une
transcription Whisper entière vers des rooms personnelles, pour des messages à
vue unique, en ayant écrit trois jours plus tôt, de sa propre main, la règle qui
l'interdit.

### Pourquoi c'est un coût DISTINCT de celui qu'on invoque d'habitude

Le reproche habituel à une copie est la **divergence future** : les deux
exemplaires s'écarteront, et l'un sera faux. C'est vrai, c'est lent, et ça se
rattrape.

Le coût mesuré ici est **immédiat** :

> **En appelant un site unique, on hérite de tout ce que ses autres appelants y
> ont fait converger. En le recopiant, on hérite de ses CINQ LIGNES et de rien
> d'autre.** Les décisions prises autour de lui — un paramètre que les voisins
> renseignent, une garde posée chez l'appelant, un invariant tenu par le type —
> ne sont pas dans les lignes qu'on recopie.

Une copie exacte d'une loi exacte peut donc être fausse **au moment où on
l'écrit**, sans qu'aucune comparaison des deux exemplaires le montre.

### La question à poser

Devant l'envie de recopier cinq lignes plutôt que d'appeler :

> **que font les AUTRES appelants de ce site, juste avant et juste après ?** —
> et pas seulement : *que fait ce site ?*

Si la réponse contient une garde, un paramètre renseigné, ou une décision
écrite, elle ne viendra pas avec la copie.

### Le signal le moins cher

Le site unique **portait le nom du lot qui l'a recopié** : il venait d'être
généralisé et renommé par ce même auteur, deux lots plus tôt. Le signal n'était
donc pas « connaître le dépôt » mais **« ai-je déjà écrit ceci ailleurs ? »** —
et un `grep` du nom de la fonction y répondait.
