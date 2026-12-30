## 2026-12-30 : Un ajout au Kernel coupé attend scellé sur l'appareil et reprend à la prochaine ouverture (#22949, #25159)

**Statut** : adoptée, premier pas de #25159 · **Issues** : #22949, #25159, #22948

### Contexte

L'app quittée, le Kernel efface ses clés et révoque sa session : la garde s'arrêtait et rien n'en restait, sauf un
« Réessayer » montré pendant l'absence, donc jamais vu.

### Décision

- **La file ne tient que du chiffré.** Avant d'envoyer, `KernelBackgroundKeep` scelle tout le lot dans `KernelKeepQueue` : les
  parts, le manifeste, et la DEK enveloppée par la clé de son dossier. C'est ce que la passerelle recevra. Ni octet clair, ni nom,
  ni clé lisible ; un dossier par compte (nom haché), protection complète, hors sauvegarde.
- **La reprise demande le code, jamais autre chose.** L'ouverture suivante du Kernel fait repartir ce qui attend
  (`KernelQueueRunner`), sous les mêmes identifiants, à partir de la dernière part reçue. Un dossier à code propre encore
  fermé garde les siens. Fermer les Réglages pendant l'envoi le laisse finir avec les seules clés de ses dossiers ; quitter
  l'onglet du panneau ou « Sortir » l'arrête. L'accueil du Kernel montre l'avancée, et le dossier à ouvrir pour finir.
- **Un refus ne retient pas les autres.** Ce qui ne vise qu'un élément (Kernel plein, demande refusée, fichier de la file
  illisible) laisse partir les suivants, et l'accueil du Kernel offre d'y renoncer. Une panne ou une session finie arrête tout.
  Un élément trop gros pour le Kernel ne se scelle pas : personne ne pourrait l'envoyer.
- **Un seul exemplaire.** Un objet déjà là ne se renvoie pas, et « Réessayer » perd ce que la file a gardé.
- **À un compte.** La déconnexion efface sa file, un Kernel détruit aussi. Un changement de compte qui garde la session la laisse,
  invisible à l'autre ; un compte retiré de l'appareil perd la sienne avec ses autres données. Un élément scellé pour un ancien Kernel s'oublie : personne ne pourrait l'ouvrir.
- **Ça se dit au retour.** L'échec survenu en absence se montre au retour, une fois ; ce qui attend se rappelle une fois par
  arrivée sur le compte, au lancement comme au changement de compte, et de nouveau après un envoi coupé.
- **Une connexion muette se remplace.** L'ouverture du Kernel restait 60 s sur une connexion qui ne répondait plus, et « Réessayer »
  reprenait la même. L'état du Kernel se demande avec 15 s de patience, puis une seule fois encore sur une connexion neuve.
- **Sans place, sans file.** Sous 500 Mo libres, l'ajout part de la mémoire comme avant.

### Conséquences

Restent à #25159 : l'envoi qui continue app fermée (URLSession d'arrière-plan, `BGContinuedProcessingTask`) et la tuile grisée avec son
pourcentage. Un MESSAGE gardé et un ajout sans code ne passent pas par la file. Une session close par le serveur, sans
déconnexion, laisse du chiffré que seul le code de ce compte ouvre.
