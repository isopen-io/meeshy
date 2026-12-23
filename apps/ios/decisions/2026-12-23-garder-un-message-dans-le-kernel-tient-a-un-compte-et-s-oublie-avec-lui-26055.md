## 2026-12-23 : Un message à garder tient à un compte et s'oublie avec lui ; sa lecture n'écrit rien en clair (#26055, #26073)

**Statut** : adoptée · **Issues** : #26055, #26073 · **Conception** : `docs/superpowers/specs/2026-12-23-kernel-messages-conversations-design.md` § 3

### Contexte

« Ajouter au Kernel » sur un message garde le message entier : texte, traductions
déjà là, auteur, pièces. Entre le geste et la garde, cette copie existe en clair
en mémoire, et un essai coupé la fait durer.

### Décision

- **Un compte.** Le brouillon nomme le compte qui l'a préparé ; le modèle, celui qui a
  ouvert le coffre. S'ils diffèrent du compte connecté, rien ne se garde. La feuille
  « Ajouter au Kernel » se ferme quand le compte change, pour un message comme pour
  des médias, et « Réessayer » ne range rien chez un autre.
- **L'oubli.** Ce qui attend un second essai n'est tenu que par son toast. Un verrouillage, un
  passage en arrière-plan, un changement venu d'un autre appareil, une déconnexion
  ou un changement de compte le vide et retire le toast. Exception : l'arrière-plan
  qui COUPE une garde de médias en vol laisse son toast proposer la suite (#23671).
- **L'arrière-plan.** Une feuille encore au code reste, voilée : le Kernel n'y a jamais
  été ouvert, et la fermer casserait sa création. Elle se ferme si le Kernel était
  ouvert pour un message, ou si c'était un second essai.
- **Les fichiers.** Chaque pièce est copiée dans un dossier privé, sous protection complète
  et hors sauvegarde, ouverte puis aussitôt retirée du disque. Elle se lit par
  fenêtres, jamais projetée : un original tronqué ou un téléphone verrouillé rend une
  erreur, pas un plantage. Un reste d'arrêt brutal part au lancement suivant.
- **La lecture.** Tout se déchiffre en mémoire, sans cache d'images partagé.
- **Le sticker de pack** se garde par sa référence : son image n'est pas à la personne. Elle
  se charge au toucher seulement, par le chargement normal des stickers, cache compris.
- **Vide se vérifie.** Sans clé de dossier, la passerelle est relue avant de dire
  « aucun message » : un autre appareil a pu en garder un.

### Conséquences

- Une pièce de plus de 64 Mo n'a pas de vignette : son symbole suffit.
- Un dépôt coupé dont le coffre n'est plus ouvert reste scellé côté serveur jusqu'au
  balayage de #21490.
