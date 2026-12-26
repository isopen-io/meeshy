# Mesures

Relevées le 2026-12-25. « `dev` » ou « avant » : le code d'avant la relecture (`baf8d7802`, puis `3c0767fbf7c`). « Branche » ou « après » : le lot fusionné dans `dev` le même jour (#26498, `764e3b84028`). Machine de 4 cœurs et 16 Go partagée entre plusieurs bancs : **les nombres d'opérations, de documents lus et d'octets sont exacts et reproductibles ; les durées donnent un ordre de grandeur.** Volumes synthétiques : ils disent comment le coût grandit, pas ce que vit la production aujourd'hui.

## 1. L'état du code

| Mesure | Valeur |
|---|---|
| Fichiers de production | 2 199 (468 896 lignes) |
| Routes servies | 1 016 |
| Fonctions de 80 lignes et plus | 739, dont 73 de 400 lignes et plus |
| La plus longue | `setupCallEvents`, 2 279 lignes |
| Fichiers pris dans une boucle d'imports | 41, en 5 groupes |
| Copier-coller littéral (jscpd) | 0,13 % |
| Erreurs si `strictNullChecks` était actif | 717 |
| Erreurs si `noImplicitAny` était actif | 518 |
| Fichiers qui passent déjà en strict | 88,7 % |
| Emplois de `any` | 581 |

**Lecture** : la duplication qui coûte n'est pas du copier-coller, c'est le même algorithme réécrit (deux diffuseurs de message, quatre listes de relais, dix écrivains de fin d'appel).

## 2. Avant et après les correctifs livrés

| Geste | Mesure | Avant | Après | Issue |
|---|---|---|---|---|
| Un message dans un groupe de 300 | commandes MongoDB de l'éventail | 7 968 | 2 168 | #26453 |
| | documents lus | 168 157 | 10 498 | |
| | durée | 14 131 ms | 3 152 ms | |
| 50 numéros de séquence simultanés | durée | 2 410 ms | 57 ms | #26453 |
| Page d'une conversation de 30 000 messages | documents lus | 30 000 | 50 | #26461 |
| Page du fil | documents lus | 16 000 | 21 | #26461 |
| Lien retrouvé par son adresse | documents lus | 20 000 | 0 | #26461 |
| Clics d'un lien | documents lus | 50 000 | 50 | #26461 |
| 60 réactions posées ensemble sur un même post | réactions rejetées (erreur 500) | 59 | 0 | #26455 |
| Réaction sur un post à 20 000 réactions | charge diffusée, préparation | 69,5 ms | 1,4 ms | #26455 |
| | charge diffusée, taille | 812 518 octets | 261 octets | |
| | synchronisation, durée | 277,6 ms | 2,5 ms | |
| | synchronisation, taille | 2 469 041 octets | 731 octets | |
| Réaction sur un message très réagi | durée | 84,0 ms | 21,0 ms | #26455 |
| 40 commentaires retirés plusieurs fois à la fois | compteurs faux | 40 | 0 | #26460 |
| Un retrait de commentaire isolé | durée | 15 ms | 18 ms | #26460 |
| Liste des conversations | documents lus | 128 084 | 43 239 | #26456 |
| Retrouver le tête-à-tête de deux personnes | documents lus | 60 076 | 315 | #26456 |
| Liste d'un invité de lien | documents lus | 60 563 | 2 | #26456 |
| Mettre un événement dans une file hors ligne pleine (500) | durée | 3 069 µs | 54 µs | #26458 |
| Un message vers 490 files pleines | temps où Redis est bloqué | 1 775 ms | 20 ms | #26458 |
| | pire attente d'un autre client Redis | 85 ms | 8 ms | |
| Instantané de présence (plateforme de 3 000 comptes) | documents lus | 6 225 | 310 | #26459 |
| | taille envoyée | 281 640 octets | 5 402 octets | |
| « Qui m'a bloqué ? » | documents lus | 3 001 | 3 | #26459 |
| Niveau de relation de 2 000 comptes | durée | 932 ms | 5 ms | #26459 |
| Fin de frappe dans un groupe de 500 | documents lus | 639 | 90 | #26459 |
| Réagir dans une conversation de 2 000 membres | contrôle d'appartenance | 98 ms | 8 ms | #26459 |
| Plateau de stories (20 000 stories en base) | documents lus | 20 008 | 68 | #26460 |
| Commentaires d'une page du fil | documents lus | 3 505 | 57 | #26460 |
| Page suivante des conversations avec un salon commun | documents lus | 65 329 | 4 275 | #26456 |
| Journal d'appels, 5 000 appels en base | durée | 2 291 ms | 40 ms | #26465 |
| | documents lus | 80 138 | 5 268 | |
| | onglet « Manqués » | erreur 500 | 51 ms | |
| Aperçu servi à un lecteur (2 000 membres) | durée | 698 ms | 22 ms | #26456 |
| Adresser une diffusion à 1 000 membres | durée | 25,4 ms | 0,32 ms | #26466 |
| Un éventail de 1 000 notifications | attente imposée aux autres requêtes | 3 727 ms | 189 ms | #26466 |
| Publier à 5 000 destinataires | boucle bloquée | 95 à 254 ms | 4 à 6 ms | #26460 |
| | publications Redis | 5 000 | 1 | |
| Liste des réactions (5 000 membres) | durée | 197,8 ms | 4,2 ms | #26455 |
| | taille | 3 926 Ko | 1 Ko | |
| Retirer une réaction | durée | 47,9 ms | 0,9 ms | #26455 |
| | documents lus | 25 000 | 20 | |
| 20 requêtes simultanées d'un même compte | opérations MongoDB | 476 à 698 | 2 | #26459 |
| 60 raccrochés en concurrence | raccrochés perdus | 31 à 53 | 0 | #26465 |
| Accusé d'un raccroché, push lente | durée | 4 046 ms | 37 ms | #26465 |
| Redis coupé en plein appel | candidat réseau relayé | jamais (8 s) | 3 ms | #26465 |
| | accusé rendu | jamais | 44 ms | |
| Battement d'un appel | lectures MongoDB | 6 | 2 | #26465 |
| Lecteur de 2 100 conversations | durée | 4 200 ms | 1 028 ms | #26456 |
| Une lettre après « @ » (1 000 membres) | durée | 151 ms | 19 ms | #26473 |
| Supprimer 50 messages pour soi | durée | 855 ms | 4,8 ms | #26457 |
| « Qui m'a bloqué ? », 2 000 candidats | durée | 867 ms | 6 ms | #26459 |
| Filtre « en ligne » d'un groupe (2 000 membres, 501 en ligne) | membres trouvés | 1 | 501 | #26479 |
| Lire un arriéré de 200 messages (1 000 membres, 300 connectés) | accusés écrits aux sockets | 60 000 | 585 | #26475 |
| Arriver dans un groupe de 20 056 messages | lignes lues | 20 057 | 1 | #26466 |
| Pastilles d'un groupe ancien | durée | 445 ms | 61 ms | #26466 |
| Envoyer un message, 5 000 connectés | recalcul des statistiques | 171 ms | 0 | #26466 |
| Page lointaine de la recherche dans un fil | durée | 18 468 ms | 2 ms | #26457 |
| Tableau de bord personnel | durée | 699 à 978 ms | 34 à 74 ms | #26481 |
| Chronologie personnelle | durée | 414 à 482 ms | 36 à 45 ms | #26481 |
| Classement « réactions reçues » (10 000 messages, 10 000 réactions) | durée | 17 000 ms | 550 ms | #26481 |
| Classement « messages envoyés » (même base) | durée | 620 ms | 80 ms | #26481 |
| Classement « réponses reçues » (même base) | durée | 45 ms | 140 ms | #26481 |
|  | compte du premier | 3 (faux) | 10 |  |
| Supprimer une conversation | documents lus en trop | 2 080 | 602 au plus | #26474 |
| Diffuser à une salle | comptes lus pour les blocages | 307 | 4 | #26459 |
| Démarrer une passerelle | clients de push Apple ouverts | 20 | 2 | #26468 |
| 20 gains de points sans appareil connecté | requêtes | 600 | 0 | #26477 |
| Diffusion à 193 personnes, 20 retours par page | e-mails partis | 153 | 193 | #26478 |
| Trois demandes d'envoi simultanées, 25 essais | départs multiples | 25 | 0 | #26478 |
| Placement de ligue arrêté au 11e membre sur 90 | joueurs placés au passage suivant | 10 | 90 | #26477 |
| Résumé quotidien, 15 000 notifications | plus grosse réponse | 1 286 113 octets | 12 613 octets | #26478 |
| Premières statistiques d'une conversation de 28 883 messages | durée | 154 629 ms | 6 892 ms | #26457 |
| Dix lecteurs des mêmes statistiques (2 878 messages) | durée | 9 034 ms | 438 ms | #26457 |
| | documents lus | 37 830 | 4 039 | |
| Un commentaire sur une publication de 5 000 | durée | 45 ms | 27 ms, 11 ms avec index | #26460, #26461 |
| Supprimer un commentaire | durée | 30,2 ms | 0,7 ms avec index | #26461 |
| Quitter une conversation | durée | 17,9 ms | 1,4 ms avec index | #26461 |
| Départ d'un groupe de 5 000 membres | durée | 2 291 ms | 86 ms | #26473 |
| Retrait d'un membre (5 000 membres) | durée | 2 083 ms | 85 ms | #26473 |
| Bannissement (5 000 membres) | durée | 2 475 ms | 104 ms | #26473 |
| Invitation dans un groupe de 5 000 membres | durée | 2 919 ms | 284 ms | #26473 |
| Compter un échange, à chaque message (5 000 membres) | documents lus | 4 980 | 1 | #26473 |
| « N en ligne » d'une communauté de 5 000 membres | durée | 792 ms | 136 ms | #26473 |
| Médias « En commun » (30 000 messages) | durée | 2 207 ms | 624 ms | #26473 |
| Galerie d'une conversation (27 565 pièces) | durée | 1 534 à 1 743 ms | 16 à 245 ms | #26474 |
| Recherche de pièces jointes | durée | 1 564 à 1 879 ms | 153 à 221 ms | #26474 |
| Réactions d'une conversation (19 762 réactions) | durée | 1 666 à 1 925 ms | 13 à 208 ms | #26474 |
| 130 mentions dans une page (10 000 comptes) | durée | 2 019 à 2 056 ms | 3 à 4 ms | #26474 |
| Page de 50 messages, salon de 4 000 membres | durée | 1 336 ms | 463 ms | #26475 |
| Dix vues de publications | commandes MongoDB | 443 | 135 | #26476 |
| Remise d'un message à 300 lecteurs connectés | commandes MongoDB | 1 787 à 1 813 | 16 | #26466 |
| | durée | 2 222 à 2 658 ms | 87 à 144 ms | |
| Pastilles de 300 destinataires (120 conversations chacun) | commandes MongoDB | 41 986 | 5 686 | #26453 |
| Pastille d'une personne, 120 conversations | requêtes | 7 | 6 | #26466 |
| | durée | 33,7 s | 7,9 à 8,4 s | |
| Contrôle de blocage (5 000 membres) | durée | 49,2 ms | 2,2 ms | #26466 |
| Savoir à qui l'on a déjà écrit en tête-à-tête | durée | 1 440,9 ms | 16,4 ms | #26473 |
| Premières lectures simultanées du code de parrainage (30 paires) | paires de codes différents | 30 | 0 | #26473 |
| 20 publications de 500 commentaires, listes par mot-dièse, à proximité et de recherche | commentaires lus | 10 000 | 60 | #26460 |
| Réactions d'un commentaire (16 000 du même émoji) | lignes lues | 16 000 | 1 | #26455 |
| Deux demandes d'ami simultanées, 20 paires | demandes écrites | 40 | 20 | #26473 |
| Une demande d'ami seule | durée | 4,4 ms | 7,9 ms | #26473 |
| Convertir un parrainage (8 000 lignes, avec index) | documents lus | 8 000 | 1 | #26461 |
| Liens d'une conversation, mes liens, mes jetons (8 000 lignes, avec index) | documents lus | 8 000 | 4 | #26461 |
| Bloc de jeu d'un joueur classé | requêtes | 41 | 33 | #26477 |
| | durée médiane | 66 ms | 50 ms | |
| Lieux d'un lien suivi (10 000 lignes) | durée | 4 544 ms | 6,3 ms | #26558 |
| Mesure des ambiances sonores | durée | 738 ms | 6,4 ms | #26558 |
| Médias partagés avec une personne (30 000 messages) | documents rendus | 29 585 | 2 555 | #26558 |
| | durée | 564 ms | 351 ms | |
| Journal des appels | durée | 79,7 ms | 23,6 ms | #26558 |
| Journal d'une personne sans appel | documents lus | 200 000 | 1 500 | #26558 |
| | durée | 337,6 ms | 17,7 ms | |
| Deux vues simultanées d'un même lecteur, sans index unique | personnes comptées pour 40 | 76 | 40 | #26558 |
| Statistiques recalculées pendant des envois, 8 essais | statistiques fausses | 5 | 0 | #26558 |
| Statistiques recalculées pendant des éditions, 8 essais | statistiques fausses | 8 | 0 | #26558 |
| Vues d'une publication (100 000 vues en base) | documents lus | 200 003 | 3 | #26570 |
| | durée | 54,9 ms | 12,2 ms | |
| Fil de publications (20 000 communautés) : gain dû à l'index `Community.createdBy`, pas à la règle | documents lus | 20 011 | 11 | #26570 |
| | durée | 50,5 ms | 38,8 ms | |
| Retirer les bannières de 5 000 personnes | durée du calcul | 879 ms | 1,2 ms | #26570 |
| Attente avant l'annonce d'un message, WebSocket, 300 personnes | durée | 26,6 ms | 0,3 ms | #26576 |
| Même attente, 5 000 personnes | durée | 2 790,9 ms | 0,3 ms | #26576 |
| Lire 5 000 membres et leurs comptes | durée | 2 123 ms | 240 ms | #26586 |
| Annonce complète d'un message, 5 000 personnes | durée | 2 172 ms | 290 ms | #26586 |
| Annonce complète d'un message, 50 personnes | durée | 8,7 ms | 7,8 ms | #26586 |
| Salons d'une communauté, page de 20 (100 membres chacun) | durée | 447 ms | 201 ms | #26586 |
| Même page, 100 salons | durée | 10 551 ms | 1 171 ms | #26586 |
| Renommer un groupe de 5 000 membres | durée | 2 520 ms | 530 ms | #26586 |
| « Vu par » d'un message, 5 000 personnes | durée | 5 309 ms | 513 ms | #26586 |

**Quatre reculs, chacun assumé**
- Les médias partagés d'une conversation de 300 messages coûtent 1 à 4 ms de plus ; à 30 000 messages, ils en coûtent 213 de moins.
- Un retrait de commentaire isolé coûte 3 ms de plus : il ne peut plus être décompté deux fois.
- Une demande d'ami coûte 3,5 ms de plus : la paire n'en garde plus deux.
- Le classement « réponses reçues » coûte 95 ms de plus : le compte du premier était faux.

Les index de #26461 ne produisent leur effet qu'une fois les migrations `2026-12-26-hot-read-indexes.mongodb.js` et `2026-12-26-link-and-token-indexes.mongodb.js` jouées. De même pour `2026-12-26-call-invitation-index.mongodb.js` (#26558) et `2026-12-26-creator-indexes.mongodb.js` (#26570).

## 3. La passerelle entière, avant et après

Deux passerelles démarrées sur deux copies de la même base (69 896 documents). « Après » réunit tous les lots et la migration d'index.

| Geste | `dev` | Branche | Branche et index |
|---|---|---|---|
| Liste des conversations (30), médiane | 2 180 à 2 478 ms | 253 ms | 264 à 305 ms |
| Recherche de conversations | 2 396 à 2 854 ms | 309 ms | 250 à 285 ms |
| Ouvrir un groupe de 300 (30 000 messages) | 128 à 153 ms | 151 ms | 71 à 83 ms |
| Page suivante de ce groupe | 158 à 186 ms | 213 ms | 37 à 46 ms |
| Fil (20 publications) | 146 à 156 ms | 149 ms | 81 à 93 ms |
| Stories | 58 à 279 ms | 49 ms | 46 à 62 ms |
| Envoyer un message à deux | 250 ms, p95 532 ms | non mesuré seul | 132 ms, p95 162 ms |
| 5 messages de suite à un groupe de 300 | la 5ᵉ réponse arrive en 8,7 s | non mesuré seul | la 5ᵉ réponse arrive en 0,7 s |

Réels, commentaires, notifications, recherche de personnes et connexion : inchangés.

**Lecture** : sans les index, ouvrir une conversation et faire défiler le fil ne gagnent rien. C'est la migration qui les accélère.

| Mémoire et processeur, même charge | `dev` | Branche et index |
|---|---|---|
| Mémoire après la charge | 1 510 Mo | 600 Mo |
| Pic de mémoire | 1 729 Mo | 786 Mo |
| Temps processeur | 252 s | 80 s |
| Pic pendant les 5 messages au groupe de 300 | 1 819 Mo | 831 Mo |
| Temps processeur de ces 5 messages | 218,8 s | 12,0 s |

Au démarrage, la mémoire ne change presque pas (542 Mo contre 511 Mo) : le gain vient de ce que chaque geste charge.

**Rien n'a changé dans les réponses** : 942 lectures (connecté et anonyme) jouées sur les deux passerelles, 921 identiques à l'octet, 21 différentes et toutes expliquées par un correctif voulu. Quatre d'entre elles répondaient une erreur 500 et répondent maintenant : statistiques des langues, statistiques des messages et classement de l'administration, combinaisons de stickers.

## 4. La maintenabilité, avant et après

Avant : `baf8d7802`, le code relu. Après : la branche du 26 décembre. Le même outil mesure les deux.

| Mesure | Avant | Après |
|---|---|---|
| Fichiers pris dans une boucle d'imports | 41 | 0 |
| Emplois de `any` (compilateur) | 581 | 521 |
| Lignes à `any` (garde `check-any-debt.sh`) | 478 | 437 |
| Erreurs sous les options strictes (`828aaf000a8`, puis la branche) | 949 | 797 |
| Imports à l'envers, services et socketio vers routes (`828aaf000a8`, puis la branche) | 73 | 14 |
| `catch` vides | 85 | 69 |
| La plus longue fonction | 2 279 lignes | 915 lignes |
| Fonctions de 80 lignes et plus | 739 | 730 |
| Fonctions de 400 lignes et plus | 73 | 72 |
| `CallEventsHandler.ts` | 3 991 lignes | 1 770 lignes |
| `MeeshySocketIOManager.ts` | 3 522 lignes | 2 759 lignes |
| `MessageHandler.ts` | 2 119 lignes | 1 635 lignes |
| `MessageTranslationService.ts` | 2 942 lignes | 2 633 lignes |
| `MessageReadStatusService.ts` | 2 293 lignes | 2 163 lignes |
| `RedisDeliveryQueue.ts` | 848 lignes | 688 lignes |
| `StatusService.ts` | 588 lignes | 414 lignes |
| `jobs/index.ts` | 423 lignes | 338 lignes |
| Paquets déclarés par la passerelle que rien n'importe | 13 | 0 |
| Scripts et documents périmés à la racine | 30 | 0 |

**Correction du 26 décembre** : une version précédente annonçait « `any` 581 puis 440 ». Les deux nombres venaient de deux outils différents ; les deux lignes ci-dessus comparent chacun à lui-même.

**Ce qui a peu bougé** : le nombre de très longues fonctions (73 puis 72). Neuf fichiers dépassent encore 1 200 lignes, comme avant.

**Le code de production a grossi** de 1 286 lignes net (0,28 %), après les 366 que #26576 et #26586 retirent : les correctifs ajoutent des lectures bornées et leurs replis, et chaque module extrait porte ses imports. Les tests en gagnent 15 671.

Six gardes empêchent le retour en arrière : boucles d'imports, sens des imports, erreurs strictes par fichier, dépendances sans import, filtre JSON refusé par MongoDB, taille des fichiers.

## 5. Un point vérifié et sain

L'écriture conditionnelle de Prisma (`updateMany({ where: condition, data })`) est exacte sur MongoDB : 40 appels simultanés, 15 essais, toujours un seul gagnant. **Placée dans une `$transaction` interactive, elle ne dépasse jamais non plus, mais elle perd des gestes légitimes** (1 à 2 sur 5). La règle à retenir : la condition dans l'écriture, sans transaction autour.

## 6. Rejouer une mesure

1. MongoDB 8 en replica set et Redis, sur la machine locale.
2. `cd services/gateway && bun run build`, puis démarrer la passerelle sur une base jetable.
3. `db.setProfilingLevel(2)`, un seul geste, puis lire `system.profile` : nombre de commandes et `docsExamined`.
4. Même geste après le correctif, sur une copie de la même base.

**Pourquoi compter les documents lus plutôt que les millisecondes** : le temps dépend de la machine, le nombre de documents lus dit si le coût suivra la taille de la base.
