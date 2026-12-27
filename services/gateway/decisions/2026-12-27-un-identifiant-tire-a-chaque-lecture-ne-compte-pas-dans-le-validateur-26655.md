## Un identifiant tiré à chaque lecture ne compte pas dans le validateur : il voyage en en-tête (#26655)

**Contexte.** Chaque page de fil porte `meta.feedRequestId`, neuf à chaque lecture (#10501). L'ETag global hache le corps envoyé : aucun fil ne pouvait donc se relire en 304, et chaque retour dans l'application retéléchargeait la page entière.

**Décision.**
- `routes/posts/listing-response.ts` (`sendListingPage`) est la seule sortie des onze scopes de `GET /social/posts` et des routes historiques des hashtags, des sons et des lieux. Le validateur s'y calcule sur la page SANS l'identifiant, après la réduction des personnes connues.
- L'identifiant reste au corps, et voyage aussi en en-tête `X-Feed-Request-Id`, sur le 200 comme sur le 304, exposé aux origines web.
- **L'en-tête désigne la lecture en cours.** Un client le préfère toujours au corps : un navigateur rend une page revalidée avec son corps d'AVANT et les en-têtes du 304.

**Écarté.** Dériver l'identifiant du contenu : deux lectures de la même page partageraient le leur, et une impression ne dirait plus de quelle lecture elle vient. Le retirer du corps : un ancien client l'y lit.

**Compatibilité.** Un ancien client lit `meta.feedRequestId` comme avant ; après un 304, il rattache ses impressions à la lecture dont il montre le corps, ce qui reste vrai de ce qu'il affiche.
