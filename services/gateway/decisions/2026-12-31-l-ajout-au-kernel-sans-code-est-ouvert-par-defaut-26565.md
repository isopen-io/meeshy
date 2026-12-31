## 2026-12-31 : l'ajout au Kernel sans code est ouvert par défaut, production comprise (#26565)

**Décision du porteur, 2026-12-31** : « active l'ajout sans code en production par défaut ».

- **Le défaut est dans le code, pas seulement dans le compose.** Le compose de l'hôte de production diffère de celui du dépôt, et la promotion ne transporte que des images : un défaut écrit dans le seul compose n'atteindrait personne. Variable absente ou vide : ouvert.
- **`false` ferme**, et toute valeur inconnue aussi. Fermer ne coupe que la création ; ce qui est déposé reste lisible.
- **Rien ne s'ouvre sans les deux index uniques de #22266.** La passerelle les relit au démarrage puis chaque minute ; s'il en manque un, elle garde l'ajout fermé et le dit au journal. Ouvrir par défaut n'est donc jamais plus permissif que la base ne le permet.
- **Retour arrière** : `KERNEL_DEPOSIT_ENABLED=false` sur l'hôte. La révision servie en production avant celle-ci sait déjà lire les dépôts, donc le retour d'image reste possible.

**Reste recommandé** : un audit cryptographique tiers, déjà noté dans la décision #25158.
