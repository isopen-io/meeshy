## La pause du Kernel s'écrit avec l'échec, et trois prix de la conception (#21491)

**Date** : 2026-12-25

**Décision** : `countFailedAttempt` (`services/kernel/kernel-failed-attempt.ts`) compte un code faux, libère la place de l'essai et pose sa conséquence dans UNE transaction conditionnée par le compteur lu : la pause et la fermeture des sessions, ou, au dixième échec, l'effacement du code et de la clé maîtresse (`DESTROYING`), que la reprise finit après un arrêt. Avant, la pause venait d'une seconde écriture, après le journal de sécurité : un essai pouvait passer entre les deux, et un arrêt de la passerelle ou une panne du journal la perdait ; au dixième échec, un onzième essai pouvait ouvrir le coffre et annuler sa destruction. Un coffre laissé dans cet état se détruit au premier regard (`isDoomed`), si ses échecs sont ceux du code en place.

**Prix assumés**

- **Qui tient une session du compte peut mener le coffre à sa destruction**, en 157 h au minimum (1 + 12 + 48 + 48 + 48, conception § 4). Un courriel part vers le propriétaire à chaque pause (un seul envoi, sans reprise s'il échoue), qui peut fermer cette session. C'est le prix d'un compteur qui détruit. Avant la destruction, cette personne a neuf essais : 9 chances sur 10^6 pour un code à 6 chiffres tiré au hasard, bien plus pour un code devinable.
- **La base ET `KERNEL_OPAQUE_SERVER_SETUP` ensemble rendent les codes essayables hors ligne** : 10^6 Argon2id pour un code à 6 chiffres. La clé se garde hors de la base et de ses sauvegardes ; un code alphanumérique relève ce prix.
- **L'AAD de la clé maîtresse (`mk:v1`) ne nomme ni le coffre ni l'époque.** Une clé enveloppée d'un autre coffre ou d'une autre époque ne s'ouvre pas pour autant : sa clé vient d'une autre `export_key` OPAQUE, propre à l'enregistrement. Un serveur malveillant peut resservir un ANCIEN couple enregistrement + clé du même coffre, donc un ancien code ; lier l'époque dans l'AAD ne l'empêcherait pas : changer de code ne change pas l'époque. Il faudrait un compteur lié à la clé ET retenu par l'appareil. L'ancien couple rouvre la même clé maîtresse, donc les données actuelles : une vieille sauvegarde de la base, avec la clé du serveur, garde l'ancien code utile. À trancher avec l'audit tiers (#23878).
- **La forme du code (`codeKind`, #22929) se lit avec une simple session de compte.** « Chiffres » désigne un code de 6 chiffres, donc un coffre plus facile à viser ; le compteur reste la défense. Valeur indicative : un client part du bon clavier et offre toujours l'autre.
- **Abaisser `KERNEL_DESTROY_AT` détruirait, à la première lecture d'état, tout coffre déjà à ce nombre d'échecs** : un tel changement demande une reprise des compteurs avant.

Les sessions se rangent hors de la transaction de l'échec : une session en usage réécrit sans cesse sa ligne, et ce conflit faisait perdre l'échec entier (mesuré : jusqu'à 14 sur 15 sous huit lectures). `requireSession` refuse donc toute session tant que la pause court ; la plus courte pause (1 h) dépasse la durée d'une session (15 min).

L'oracle du mot de passe de `/kernel/destroy` est fermé par #26091.
