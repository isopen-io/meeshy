## 2026-12-25 : La protection d'une pièce chiffrée de bout en bout voyage scellée avec elle ; inconnue, la pièce se lit mais ne sort pas (#26446)

**Statut** : Accepté. Livré dans `packages/shared` ; écrit sur iOS et Android, à prouver par leurs CI. Relecture `auditeur-adversarial` requise avant fusion.

### Contexte

Vue unique, flou et effets d'une pièce chiffrée ne voyageaient que sur la ligne que la passerelle sert. Un serveur compromis pouvait servir `isViewOnce: false` sur une photo à vue unique : l'application du destinataire proposait alors de l'enregistrer, de la partager et de la garder au Kernel, sans que rien ne le montre. iOS et Android perdaient en plus ces drapeaux en reconstruisant la pièce depuis son pointeur.

### Décision

1. **Le pointeur porte `protection`** : `{ effectFlags, isBlurred, isViewOnce, maxViewOnceCount? }`, dans le contenu que libsignal chiffre et authentifie. Le contenu reste en version 1 : un client antérieur ignore la clé (#13048). Aucune primitive nouvelle.
2. **L'émetteur l'écrit toujours**, même pour dire « rien ». C'est ce qui sépare « l'auteur ne protège pas » de « l'auteur n'a rien dit ».
3. **Le lecteur fait l'union du scellé et de la ligne servie** (`effectiveE2EEAttachmentProtection`) : le serveur peut ajouter une restriction, jamais en lever une, ni relever le nombre d'ouvertures.
4. **Protection absente ou hors contrat = inconnue.** La pièce s'affiche comme avant (#9223), et les gestes qui la font sortir sont retenus : garder au Kernel, enregistrer, partager, imager, publier. Le texte du message se copie toujours.

### Pourquoi un ancien message n'est pas une exception

Un message d'un client antérieur et un message dont on aurait voulu masquer la protection ont la même forme : pas de champ. Une exception fondée sur la date ou sur la version annoncée se fonderait sur ce que dit le serveur, donc sur ce dont on se protège. La règle est une seule, sans exception, mes propres anciens envois compris.

**Conséquence assumée** : les pièces chiffrées reçues d'un client qui n'écrit pas encore le champ, et celles d'avant ce changement, ne s'enregistrent plus ni ne se gardent. L'auteur peut les renvoyer depuis une version à jour.

### Hors du modèle

- La durée d'un éphémère reste sur la ligne servie : seul son bit est scellé, et il ferme déjà les sorties.
- La protection du TEXTE d'un message chiffré n'est pas scellée par ce champ.
- Un destinataire malveillant, ou un client modifié, copie ce qu'il déchiffre. Le champ protège contre le serveur, pas contre le destinataire.
- Un serveur hostile peut encore sur-protéger une pièce (déni de service).
- Le protocole d'ensemble demande toujours un audit cryptographique tiers.
