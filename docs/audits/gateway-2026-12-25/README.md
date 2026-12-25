# Relecture de la passerelle, 25 décembre 2026

Compte rendu daté. **L'état d'une tâche se lit dans son issue GitHub, pas ici.** Code relu : `services/gateway` sur `dev` (`baf8d7802`). Correctifs fusionnés dans `dev` par #26498 (`764e3b84028`), avec les cinq autres PR alors ouvertes.

## Le verdict

La passerelle est solide sur ses règles : elles sont écrites, testées et souvent bien pensées. Elle est fragile sur trois points.

1. **Elle travaille beaucoup trop par geste.** Un message envoyé dans un groupe de 300 personnes déclenchait 7 968 commandes à la base, contre 2 168 aujourd'hui.
2. **Elle perd du travail sans le dire.** Des alertes, des purges et des relances échouent sans trace ni nouvel essai.
3. **La même règle vit à plusieurs endroits.** Les copies divergent, et chaque correction en oublie une.

Aucune réécriture n'est nécessaire. Les corrections se font une par une, sans casser les applications installées.

## Ce qui est corrigé

| Gravité | Corrigées | En partie | À faire | Total |
|---|---:|---:|---:|---:|
| critique | 12 | 1 | 1 | 14 |
| majeur | 46 | 10 | 40 | 96 |
| mineur | 7 | 4 | 61 | 72 |
| **Total** | **65** | **15** | **102** | **182** |

Les plus visibles pour une personne qui utilise Meeshy :

- la liste et la recherche de conversations ne relisent plus toute la plateforme ;
- un raccroché, une réaction ou un message en attente ne se perd plus quand deux gestes tombent ensemble ;
- une alerte SOS ou d'inactivité que personne n'a reçue repart ;
- partager ou modifier une publication regardée n'échoue plus ;
- le nombre de membres et les compteurs de statistiques sont justes.

**Ce qui n'a presque pas bougé** : les fonctions très longues (72 dépassent 400 lignes, contre 73). Le plan pour les découper est dans `architecture-cible.md`.

Mesures avant et après : `mesures.md`.

## Ce qui reste, dans l'ordre

52 fiches critiques ou majeures restent ouvertes, en tout ou partie, et 65 mineures. Les critiques d'abord :

- [lecture-2](fiches/lecture.md) (#26456) : Pour afficher 30 aperçus, la liste charge tous les messages et tous les membres des 30 conversations : un `take` imbriqué est appliqué en mémoire
- [social-2](fiches/social.md) (#10021) : Une étape de purge d'un compte supprimé qui échoue n'est jamais rejouée

Puis les majeures rapides (effort S), le meilleur rapport gain/temps :

- [temps-reel-6](fiches/temps-reel.md) (#26458) : L'agent ne reçoit jamais les nouveaux messages : son client est donné au gestionnaire après la construction de MessageHandler, qui garde `null`
- [envoi-message-1](fiches/envoi-message.md) (#26466) : Un membre qui arrive dans un groupe fait écrire une ligne « reçu » pour tout l'historique d'avant son arrivée, y compris les messages qu'il n'a pas le droit de lire
- [envoi-message-5](fiches/envoi-message.md) (#26466) : Les statistiques de conversation sont recalculées à chaque envoi, comptent chaque message deux fois, et aucun écran ne les lit
- [envoi-message-6](fiches/envoi-message.md) (#26466) : Les pastilles en direct relisent tout l'historique dès qu'un seul membre n'est jamais venu
- [lecture-5](fiches/lecture.md) (#26457) : Chaque page de messages charge les accusés de tous les membres pour les 50 messages, alors que les clients ne les affichent que sur leurs propres messages
- [social-8](fiches/social.md) (#26459) : « Qui m'a bloqué ? » balaie toute la table User à chaque fil et chaque présence : l'index prévu pour cette question n'est jamais utilisé.
- [social-9](fiches/social.md) (#26460) : L'export RGPD des messages est coupé à 10 000 sans le dire, et aucun paramètre ne permet d'obtenir le reste.
- [traduction-media-4](fiches/traduction-media.md) (#26467) : Une conversation dont la traduction automatique est coupée voit ses vocaux traduits en anglais et en français, puis ses messages texte aussi pendant une minute
- [traduction-media-6](fiches/traduction-media.md) (#26467) : La sonde de santé déclare le traducteur en ligne alors qu'il est absent, et le disjoncteur ne peut pas s'ouvrir sur son silence
- [traduction-media-9](fiches/traduction-media.md) (#26467) : Un envoi dont toutes les pièces échouent rend 200 avec une liste vide et consomme le quota, et un envoi de 31 pièces rend 500 au lieu de 413
- [traduction-media-10](fiches/traduction-media.md) (#26467) : L'appelant abandonne avant le client ZMQ, qui continue de renvoyer : une analyse de voix peut tourner cinq fois pour une réponse que personne n'attend
- [plateforme-4](fiches/plateforme.md) (#26468) : Aucun délai de sélection MongoDB n'est posé : pendant une coupure, chaque requête occupe la passerelle et le client 30 secondes
- [plateforme-6](fiches/plateforme.md) (#26468) : L'adaptateur Redis de Socket.IO bloque la sonnerie des appels quand Redis ne répond plus, accumule les diffusions sans borne, et coûte quatre fois plus cher pour une seule passerelle
- [plateforme-8](fiches/plateforme.md) (#26468) : La sonde du traducteur reste verte environ 83 minutes sans traducteur, et c'est elle qui valide une promotion en production
- [architecture-1](fiches/architecture.md) (#26468) : Le service de push existe en deux exemplaires dans le même processus, et son initialisation n'est pas protégée contre les appels simultanés : des clients APNs orphelins fuient, et le disjoncteur affiché n'est pas celui des messages.
- [relations-communautes-liens-5](fiches/relations-communautes-liens.md) (#26473) : Un lien limité en nombre d'invités simultanés finit fermé pour tout le monde : la place d'un invité retiré, banni ou révoqué n'est jamais rendue
- [relations-communautes-liens-6](fiches/relations-communautes-liens.md) (#26473) : Inviter quelqu'un dans un groupe de 5 000 membres lit les 5 000 fiches pour en vérifier une seule, et prend 10 à 13 s
- [relations-communautes-liens-10](fiches/relations-communautes-liens.md) (#26473) : La liste « mes communautés » joint toutes les adhésions de la plateforme au lieu de partir de celles du lecteur
- [jeu-travaux-planifies-2](fiches/jeu-travaux-planifies.md) (#26478) : Une diffusion e-mail ciblée sur les inactifs saute des destinataires : la page suivante est comptée sur une liste qui rétrécit pendant l'envoi
- [jeu-travaux-planifies-8](fiches/jeu-travaux-planifies.md) (#26477) : Un joueur d'un duo réussi n'est jamais payé si son crédit échoue une fois : le code dit « réclamation rendue », mais personne ne la reprend
- [administration-portes-4](fiches/administration-portes.md) (#26478) : Une diffusion peut partir deux fois à tous les membres, et une diffusion interrompue par un redéploiement reste bloquée pour toujours
- [administration-portes-7](fiches/administration-portes.md) (#26474) : Ouvrir la fiche d'un membre parcourt en entier les collections des messages, des réactions et des médias
- [motifs-transverses-6](fiches/motifs-transverses.md) (#26474) : Chaque message modifié, supprimé ou expiré parcourt toute la collection des notifications
- [motifs-transverses-11](fiches/motifs-transverses.md) (#26481) : Le tableau de bord personnel compte ses messages en parcourant ceux de toute la plateforme, et aucun client ne l'appelle
- [services-medias-complet-3](fiches/services-medias-complet.md) (#26457) : « Supprimer pour moi » sur plusieurs messages joint tous les membres de la conversation pour chaque message : 0,9 à 1,5 seconde de base

Une fiche par constat : `index-des-fiches.md`. Chaque fiche donne la preuve, les étapes, le code avant et après, le test qui doit échouer d'abord, et pourquoi la solution est meilleure.

## Comment appliquer une fiche

Lire `appliquer-une-fiche.md` : dix minutes, une fiche à la fois, un commit par fiche.

## Ce qui attend une décision du porteur

`decisions-du-porteur.md`.

## Couverture et limites

Trois passes ont lu les fichiers de production de la passerelle : seize domaines, puis les 40 % de lignes jamais ouvertes aux deux premières. Un constat réfuté n'a pas de fiche.


- Chaque constat a été relu par un second agent chargé de le réfuter.
- Les volumes de mesure sont synthétiques : ils montrent comment un coût grandit, pas ce que vit la production.
- Les scripts de migration et de réparation de données ont été écrits, jamais exécutés sur le staging ni sur la production.
- Les constats de sécurité ne figurent pas dans ce dossier, qui est public.

## Les fichiers

| Fichier | À quoi il sert |
|---|---|
| `architecture-cible.md` | Où chaque règle doit vivre, et dans quel ordre y aller |
| `mesures.md` | Les chiffres, avant et après |
| `index-des-fiches.md` et `fiches/` | Un constat, une solution, une preuve |
| `appliquer-une-fiche.md` | Le mode d'emploi pour un agent moins expérimenté |
| `decisions-du-porteur.md` | Les choix que le code ne peut pas trancher |
