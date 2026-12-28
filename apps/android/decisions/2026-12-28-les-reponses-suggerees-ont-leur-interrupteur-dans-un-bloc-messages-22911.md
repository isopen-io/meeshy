# Les réponses suggérées ont leur interrupteur, dans un bloc « Messages » des Réglages, et la conversation ouverte le lit en direct (2026-12-28, #22911, décision porteur D4 #22886)

**Contexte.** Le porteur a tranché D4 : un réglage par surface, celui des messages activé par défaut, celui des commentaires plus tard (#22921). Le contrat est `message.suggestedRepliesEnabled` (`packages/shared/types/preferences/message.ts`, défaut `true`). Android tenait la valeur dans une constante (`SuggestedRepliesSetting.ENABLED = true`), sans interrupteur.

**Décision.**
- **Le champ vit dans `MessagePreferences`** (`:core:model`), défaut `true`. Le décodage tolérant du bloc le lit sans code de plus : absent ou mal typé ⇒ activé, et ses voisins restent lus. Il s'écrit par `UserPreferencesManager.updateMessage` : appliqué et gardé sur l'appareil à l'instant, puis mis en file vers la passerelle comme les autres champs du bloc.
- **Le contrôleur lit la préférence en direct** (`SuggestedRepliesController`, cinquième flux de son `combine`). Coupé, la liste ouverte disparaît et un brouillon en cours est annulé ; rallumé, la liste revient à l'ancre suivante, jamais sur celle qu'on vient de couper. C'est la loi du coordinateur (`Disabled` n'est pas transitoire), que `SuggestedRepliesCoordinatorTest` épingle désormais. La constante est retirée.
- **L'interrupteur se pose dans un bloc « Messages »** de la strate de la vie (`SettingsHubSectionId.MESSAGES`, après Apparence, avant Voix), seul sur sa carte : le bloc iOS `SettingsBlockID.messages` que le même lot pose, avec sa teinte (`tileSky`) et ses icônes (`bubble.left.and.bubble.right.fill` pour le bloc, `text.bubble.fill` pour la rangée). À l'ouverture, le bloc `message` est relu depuis la passerelle ; une écriture en attente n'est jamais écrasée.
- **Le (i) ne promet que ce que D9 (#22891) tient** : ni les messages ni les suggestions ne quittent l'appareil. Il ne dit pas « rien n'en sort », des compteurs d'usage sans texte pouvant partir.

**Écart de texte à iOS.** Les clés portent le nom que le convertisseur donnerait aux clés iOS (`settings.messages.suggested_replies.*` ⇒ `settings_messages_suggested_replies_*`) et restent `android-only` tant qu'iOS ne les a pas livrées : leur adoption sera un changement de statut au manifeste. La note d'iOS dépasse 80 caractères dans cinq langues ; celle d'Android, plus courte, tient sous le cliquet du texte natif. Le jour de l'adoption, la plus courte des deux sert les deux plateformes.

**Écarté.** Ranger l'interrupteur sous « Fonctions de l'interface » : ce bloc est sous le pli et parle de l'interface de l'app, pas de ce qu'on écrit. Garder la constante à côté de la préférence : deux sources pour une même question.

**Déploiement.** Le bloc `message` est validé strictement par la passerelle : un client qui envoie `suggestedRepliesEnabled` à une passerelle qui ne le connaît pas se voit refuser l'écriture. La passerelle part donc avant ce client.

**Preuve.** `MessagePreferencesSuggestedRepliesTest`, `SettingsHubCatalogTest`, `SuggestedRepliesCoordinatorTest` (`:core:model`, `jvm-check`) ; `SuggestedRepliesControllerTest` (`:feature:chat`) ; `MessageSettingsViewModelTest`, `SettingsMessagesSectionComposeTest` (`:feature:settings`).
