# Une garde dont la rupture ne produit aucun rouge ne peut pas attendre la cause de sa rupture

**2026-11-30 — #21081, #16800.**

Quatre exclusions de confidentialité de la passerelle se composaient depuis des
cartes de PROCESSUS (`userSockets`, `connectedUsers`) alors que l'émission
traverse les nœuds par le redis-adapter. Le défaut était LATENT : la production
ne fait tourner qu'une passerelle.

Les en-têtes de deux des quatre handlers l'ÉCRIVAIENT, depuis la pose de leur
filtre, et l'un d'eux écrivait aussi exactement pourquoi il fallait le corriger
avant d'en avoir besoin :

> « la garde s'armerait par une opération d'INFRASTRUCTURE, sans qu'un témoin
> rougisse »

C'est le discriminant, et il tranche seul la question « faut-il réparer un défaut
latent ? ». Un défaut latent dont l'armement **casse un test** peut attendre : le
jour où quelqu'un l'arme, il l'apprend. Un défaut latent dont l'armement est une
ligne de `docker-compose.yml`, un `--scale`, un autoscaler, ne sera jamais appris
par personne — il n'y a aucun chemin par lequel l'information remonte. Le
symptôme serait qu'un blocage cesse PARTIELLEMENT de fonctionner pour les paires
réparties sur deux nœuds, et personne ne mesure ça.

## La question à poser à tout défaut qu'on classe « latent »

Pas « quelle est la probabilité qu'il s'arme ? » mais :

> **« Si quelqu'un l'arme, qu'est-ce qui le lui dit ? »**

Trois réponses, trois urgences :

| ce qui le dit | verdict |
|---|---|
| un test, un gate, une compilation | peut attendre — l'armement porte son propre signal |
| un symptôme observable (erreur, latence, écran blanc) | peut attendre, à condition que quelqu'un regarde |
| **rien** | ne peut pas attendre, quelle que soit la probabilité |

La troisième ligne est celle des gardes de confidentialité en général : leur
rupture est silencieuse par nature, puisque le symptôme est que quelqu'un REÇOIT
ce qu'il n'aurait pas dû, et que personne ne vient le signaler.

## Et la portée écrite est ce qui a rendu le lot possible

Les deux en-têtes qui nommaient la limite disaient aussi « un invariant annoncé
plus fort qu'il n'est vaut moins que pas d'invariant ». C'est cette phrase, et
l'issue qu'elle a fait ouvrir, qui ont permis de trouver les quatre sites en une
passe plutôt que de les redécouvrir un par un. **Écrire la portée d'une garde ne
la répare pas, mais c'est la seule chose qui garde la réparation possible** — et
c'est pourquoi le doc-comment qui la porte doit basculer dans le même lot que la
réparation, sinon il continue d'annoncer une limite qui n'existe plus.
