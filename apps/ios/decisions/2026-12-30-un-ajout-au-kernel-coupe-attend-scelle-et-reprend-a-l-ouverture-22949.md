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
  l'onglet du panneau ou « Sortir » l'arrête.
- **Un seul exemplaire.** Un objet déjà là ne se renvoie pas, et « Réessayer » perd ce que la file a gardé.
- **À un compte.** La déconnexion efface sa file, un Kernel détruit aussi. Un changement de compte qui garde la session la laisse,
  invisible à l'autre. Un élément scellé pour un ancien Kernel s'oublie : personne ne pourrait l'ouvrir.
- **Ça se dit au retour.** L'échec survenu en absence se montre au retour, une fois ; ce qui attend se rappelle une fois par lancement.
- **Sans place, sans file.** Sous 500 Mo libres, l'ajout part de la mémoire comme avant.

### Conséquences

Restent à #25159 : l'envoi qui continue app fermée (URLSession d'arrière-plan, `BGContinuedProcessingTask`) et la tuile grisée avec son
pourcentage. Un MESSAGE gardé et un ajout sans code ne passent pas par la file. Une session close par le serveur, sans
déconnexion, laisse du chiffré que seul le code de ce compte ouvre.
