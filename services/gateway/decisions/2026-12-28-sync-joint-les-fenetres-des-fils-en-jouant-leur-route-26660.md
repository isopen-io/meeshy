## 2026-12-28 : `/sync` joint les fenêtres des fils changés en jouant leur propre route

**Refs** #26660, #26647.

Au retour, un client lisait la liste changée, puis une fenêtre de messages par fil. `GET /sync?…&conversationRow=list&windows=N` rend les deux en une réponse.

**La fenêtre jointe est la réponse de `GET /conversations/:id/messages`, jouée dans le processus avec les en-têtes de l'appelant.** Pas la collection `messages` de `/sync` : celle-ci est triée du plus ancien au plus récent sur toutes les conversations, donc elle ne forme pas une fenêtre contiguë, et elle n'accuse aucune remise. La double coche de l'expéditeur aurait régressé.

**Ce que cela évite.** Une seconde composition des mêmes gardes : accès, blocages, effacements personnels, vue unique, éphémères, présence. Le prix est une authentification par fil, que la lecture unitaire payait déjà avec un aller-retour réseau en plus. Chaque fenêtre compte dans le débit de l'appelant, comme avant.

**Bornes.** Trente messages, dix fils, cinq lectures à la fois. Le poids de la page se regarde AVANT chaque groupe de lectures : une fenêtre lue a fait avancer la remise, donc elle part toujours. La page peut dépasser son poids d'un groupe.

**Validateur.** Chaque fenêtre entre dans l'ETag de `/sync` par son propre validateur, et l'ETag devient faible. Sans `windows`, la réponse et son ETag sont ceux d'avant.

**Un fil absent** se lit par sa route. Une ancienne passerelle ignore le paramètre et ne rend pas `windows`.
