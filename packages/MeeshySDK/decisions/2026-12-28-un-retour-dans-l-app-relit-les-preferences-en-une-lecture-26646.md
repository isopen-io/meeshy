## 2026-12-28 : Un retour dans l'app relit les préférences en UNE lecture (#26646)

**Contexte.** Un retour relisait six routes : les préférences, les consentements, les paires de langues, les catégories, les préférences par conversation. Le retour était étranglé à cinq minutes et comptait sur la reconnexion pour relire les paires de langues, qui n'ont pas d'événement (#26310). Depuis qu'un court passage en arrière-plan garde les sockets ouverts, cette reconnexion n'a plus lieu.

**Décision.**
- `GET /me/preferences?include=categories,conversations,consents,translation-display` sert tout. Un bloc absent (passerelle antérieure, bloc en panne) se lit à sa route, et lui seul. Une passerelle qui ne joint rien est retenue pour la session : les lectures unitaires partent alors en parallèle, comme avant.
- Chaque retour relit, sans étranglement ; la passerelle répond 304 quand rien n'a bougé. Sockets vivants : tout de suite. Sinon, à la reconnexion, au plus cinq secondes après.
- `UserPreferencesManager.servedLists(readAfter:)` partage cette lecture avec la liste des conversations. L'instant demandé est celui de la connexion : une lecture partie avant elle n'a rien vu de la coupure.
- Les deux listes jointes sont une première page de cent. Pleine, elle laisse la suite à la route unitaire.
