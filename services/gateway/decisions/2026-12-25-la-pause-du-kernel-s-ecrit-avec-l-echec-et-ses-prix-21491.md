## La pause du Kernel s'écrit avec l'échec, et trois prix de la conception (#21491)

**Date** : 2026-12-25

**Décision** : `countFailedAttempt` (`services/kernel/kernel-failed-attempt.ts`) compte un code faux, libère la place de l'essai et pose la pause dans UNE écriture conditionnée par le compteur lu. Avant, la pause venait d'une seconde écriture, après le journal de sécurité : un essai pouvait passer entre les deux, et un arrêt de la passerelle ou une panne du journal la perdait.

**Prix assumés**

- **Qui tient une session du compte peut mener le coffre à sa destruction**, en 157 h au minimum (1 + 12 + 48 + 48 + 48, conception § 4). Le propriétaire est prévenu par courriel à chaque pause et peut fermer cette session. C'est le prix d'un compteur qui détruit : le contenu est perdu, jamais lu.
- **La base ET `KERNEL_OPAQUE_SERVER_SETUP` ensemble rendent les codes essayables hors ligne** : 10^6 Argon2id pour un code à 6 chiffres. La clé se garde hors de la base et de ses sauvegardes ; un code alphanumérique relève ce prix.
- **L'AAD de la clé maîtresse (`mk:v1`) ne nomme ni le coffre ni l'époque.** Une clé enveloppée d'un autre coffre ou d'une autre époque ne s'ouvre pas pour autant : sa clé vient d'une autre `export_key` OPAQUE, propre à l'enregistrement. Un serveur malveillant peut resservir un ANCIEN couple enregistrement + clé du même coffre, donc un ancien code ; lier l'époque dans l'AAD ne l'empêcherait pas, puisqu'il resservirait l'époque aussi. Changer l'AAD imposerait une migration de tous les coffres : à trancher avec l'audit tiers (#23878).

L'oracle du mot de passe de `/kernel/destroy` est fermé par #26091.
