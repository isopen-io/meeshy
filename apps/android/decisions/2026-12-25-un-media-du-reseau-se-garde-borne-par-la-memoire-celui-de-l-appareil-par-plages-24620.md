# Un média du réseau se garde borné par la mémoire, celui de l'appareil par plages (#24620)

**Contexte.** « Ajouter au Kernel » scelle un média par parts de 7 Mio ; seule sa lecture tenait encore le clair entier. Un média de l'appareil (pellicule, pièce chiffrée ouverte ici) s'ouvre à une adresse `content://` qui se lit à n'importe quelle position.

**Décision.**
- **Un média de l'appareil se lit par plages** (`KernelRangedSource`) : une part à la fois en mémoire, rien sur le disque. Sa seule borne est celle du Kernel (`KernelCrypto.MAX_PLAIN_SIZE`, 3,5 Gio, celle de la passerelle).
- **Un média du réseau, du cache média ou d'une autre app se lit en flux, entier en mémoire** (`KernelKeepReader`). Il est refusé au-delà de 100 Mio (`KernelKeepIncoming.MAX_IN_MEMORY`, « trop volumineux ») ou du tiers du tas libre (« mémoire insuffisante »), avant le premier octet quand sa taille est annoncée.

**Raison de la borne.** Une garde relit chaque part : à un nouvel essai, après le code, quand un jeton d'ajout meurt. Un flux ne se relit pas. Le relire par plages sur le réseau demande que le serveur honore `Range` sur toute adresse servie et que le média ne change pas d'une part à l'autre (`ETag` + `If-Range`) : sans cette preuve, deux versions se mêleraient sous un même sceau. Ce contrat n'est pas mesuré.

**Écarté.** Un fichier temporaire : `KernelNoDiskTest` interdit tout clair sur le disque, même effacé ensuite.

**Pour lever la borne.** Une source réseau qui implémente `KernelPlainSource` par requêtes `Range`, ouverte seulement sur une réponse `206` à `ETag` fort, sinon la lecture bornée ; puis les plages du cache vidéo, que Media3 sait positionner. Le reste de la garde ne change pas.
