## La passerelle SERT la liste de ce que le Sang ouvre ; aucun client ne la recopie (2026-12-21, #25220, #20362)

**Statut** : Accepté — décision de dessin du 2026-12-21, sous la décision porteur de #25217 (le mode fantôme ne s'applique pas entre Sangs, et entrer en Sang vaut accord à tout ce que le Sang ouvre).

**Contexte** : les trois clients (web, iOS, Android) montrent UNE liste de ce que le Sang ouvre et recueillent UN accord à cette liste, `{ acceptsBloodBundle: true, version }` au rituel et `PUT /relations/:userId/blood-bundle { version }` pour un Sang déjà scellé. La version (`BLOOD_BUNDLE_VERSION`, `packages/shared/utils/blood-bundle.ts`) est la preuve de ce qui a été montré : un accord à une version antérieure ne vaut pas pour la nouvelle (`409 RELATION_BLOOD_BUNDLE_OUTDATED`).

Le texte vit dans `packages/shared/utils/blood-bundle-labels.ts`, en sept langues, scellé par une empreinte liée à la version (`__tests__/blood-bundle-labels.test.ts`). La question était : qui le met sous les yeux de l'utilisateur ? Si chaque client en garde une copie, la version qu'il renvoie à l'accord dit ce qu'il CROIT avoir montré, pas ce qu'il a montré : un client livré avant un changement de liste montrerait l'ancien texte et ne saurait renvoyer que l'ancienne version (refusée), ou la nouvelle sans l'avoir montrée.

**Décision** :
1. **`GET /api/v1/relations/blood-bundle`** (`routes/relations/blood-bundle-listing.ts`) sert, à un compte authentifié, la liste prête à rendre : `bloodBundleListing({ language, readerIsMinor })` (`packages/shared/utils/blood-bundle-listing.ts`), une projection PURE de la copie et de l'ordre de `BLOOD_BUNDLE_GROUPS` / `BLOOD_BUNDLE_UNHELD_TRACES`. La réponse porte `version`, à renvoyer telle quelle à l'accord.
2. **`{date}` est rempli par la passerelle** (la date de la version, en lettres, en UTC, chiffres latins dans les sept langues) ; **`{name}` reste dans le texte**, le client y met le nom de l'autre personne. La route ne prend AUCUN identifiant d'utilisateur : elle ne lit que le lecteur.
3. **La langue** : `?language=` s'il désigne une des sept langues servies, sinon la langue de cadrage du lecteur (`recipientLanguage`, `utils/recipient-language.ts`), sinon le français. Une langue inconnue n'est jamais une erreur.
4. **La phrase du mineur** n'est servie qu'à un lecteur mineur DÉCLARÉ (`isDeclaredMinor`, `@meeshy/shared/utils/age`) ; un âge inconnu ne la sert pas.
5. **Le schéma de réponse déclare chaque champ** de la projection : la sérialisation retire tout champ non déclaré, et un témoin compare la réponse sérialisée à la projection, champ à champ, en français, en arabe et en allemand.

**Alternatives rejetées** :
- *Miroirs natifs des libellés* (un catalogue Swift, un catalogue Kotlin, des clés i18n web, tenus égaux par une garde) : trois copies d'un texte qui fait foi d'un consentement, une version d'application pour chaque changement de liste, et une version renvoyée qui dit ce que le client a embarqué plutôt que ce qu'il a montré. `blood-bundle-labels.test.ts` interdit déjà ces clés dans les catalogues clients.
- *Servir la copie brute (`BloodBundleCopy`) et laisser l'ordre au client* : chaque client réécrirait l'assemblage (groupes, lignes, traces, phrase du mineur, date), soit trois jumelles d'une même règle.
- *Remplir `{name}` côté serveur* : il faudrait un identifiant d'utilisateur en paramètre, donc une lecture d'un tiers, et le nom affiché est déjà celui que le client tient (surnom, carnet).

**Conséquences** :
- Un client ancien montre toujours la liste courante, et un changement de liste n'exige aucune nouvelle version d'application.
- La liste exige le réseau. Un client peut garder la dernière réponse en cache pour l'afficher, mais il renvoie la `version` de ce qu'il a affiché : si elle est périmée, le `PUT` répond 409 et le client relit la liste.
- Les catalogues d'adresses natifs (`packages/MeeshySDK/.../Endpoints`, `apps/android`) reçoivent la route par leurs générateurs, dans les lots clients.
