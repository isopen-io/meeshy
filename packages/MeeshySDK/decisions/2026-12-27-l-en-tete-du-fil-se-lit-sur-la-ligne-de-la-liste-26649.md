## 2026-12-27 : l'en-tête du fil se lit sur la ligne de la liste (#26649)

**Statut** : Accepté

**Contexte** : ouvrir un fil envoyait deux lectures pour peindre l'en-tête : l'appel en cours (route plafonnée à dix par minute, dont le 429 était avalé) et les points de série. La liste sert déjà les deux champs, et la socket les tient à jour.

**Décision** :
- **L'appel en cours** : l'app demande à la passerelle seulement si la ligne annonce un appel, ou si aucune ligne à jour ne répond. `ConversationSyncEngine.listIsCurrent` dit si la liste fait foi : socket ouvert, et liste rattrapée depuis la dernière coupure.
- **Une ligne qui annonce un appel est vérifiée** : une fin d'appel manquée la laisserait mentir, et rejoindre demande la session complète.
- **Les points de série** : une relecture par conversation et par connexion. Un geste crédité sur un autre appareil pendant une coupure ne pousse pas ici ; entre deux coupures, `engagement:conversation-updated` suffit. Un échec ne compte pas.

**Repli** : fil ouvert par une notification ou un lien, liste en retard ou socket coupé : la requête part comme avant.

**Limite acceptée** : au tout premier démarrage, un appel né entre la lecture de la liste et l'ouverture du socket n'apparaît dans l'en-tête qu'à l'événement suivant de la conversation. La sonnerie, elle, passe par l'événement d'appel ou par le push.
