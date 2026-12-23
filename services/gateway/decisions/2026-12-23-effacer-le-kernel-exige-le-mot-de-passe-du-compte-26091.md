# Effacer le Kernel exige le mot de passe du compte, partout (#26091)

**Date** : 2026-12-23

**Demande du porteur** : « le lien de suppression ne doit apparaître qu'à partir de plusieurs échecs […]. Et l'effacement se fait par la validation du mot de passe du compte. »

**Décision**

- `POST /me/kernel/destroy` et `POST /me/kernel/destroy/confirm` passent par la même garde, `services/kernel/kernel-destroy-password.ts`. Le lien du courriel ne suffit plus, même sous session.
- Le mot de passe se vérifie AVANT le jeton. Un refus ne consomme pas le lien, et l'état du lien ne se dit qu'à qui connaît le mot de passe.
- Cinq essais par heure et par compte, communs aux deux routes. Chaque essai réserve sa place avant la vérification ; un mot de passe juste la rend. Ce seau ne ferme que l'effacement.
- Compteur illisible : `503 KERNEL_DESTROY_UNAVAILABLE`, rien n'est effacé. Sans client Redis au démarrage, le compteur vit dans la mémoire de l'instance, comme les autres limiteurs.
- Codes : `INVALID_PASSWORD` (400), `PASSWORD_REQUIRED` (400, ancien client), `PASSWORD_NOT_SET` (409, mener à la création d'un mot de passe), `RATE_LIMIT_EXCEEDED` (429, `retryAfter`). Jamais 401.
- L'effacement se propose à partir du premier échec dont le courriel le propose (le 5e) : `kernelOffersDestroy`, dérivée de l'échelle partagée.

**Rétrocompatibilité** : une page web ouverte avant ce lot n'envoie pas de mot de passe. Elle est refusée sans rien effacer, et son lien reste valable.

**Ce qui ne change pas** : la destruction au 10e échec et la suppression du compte.
