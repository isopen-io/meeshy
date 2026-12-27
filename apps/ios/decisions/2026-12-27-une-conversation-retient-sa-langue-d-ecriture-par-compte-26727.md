## 2026-12-27 : Une conversation retient sa langue d'écriture, par compte et sur l'appareil (#26727)

**Statut** : adoptée · **Issues** : #26727, #26317, #26463

### Décision

- **Les rangs vivent dans le SDK, et nulle part ailleurs.** `ComposeLanguageMemory`
  (miroir de `packages/shared/utils/compose-language-memory.ts`, vecteurs communs)
  descend : décision de l'auteur, brouillon repris, dernière langue écrite dans la
  conversation, interface. L'app ne dit que ce qui les nourrit :
  `ConversationWritingLanguage.opening(draft:)` à l'ouverture, `noteSent(text:in:)`
  à l'envoi.
- **La mémoire est côté app** (`ComposeLanguageMemoryStore`, derrière
  `ComposeLanguageMemoryProviding`) : elle lit le compte connecté et décide quand
  oublier, ce qui est une règle de produit. Elle tient par compte, dans
  `UserDefaults`, en paires `[conversation, langue]` rangées de la plus ancienne à
  la plus récente, bornées à 1 000 par compte comme sur le web et Android. Elle ne
  garde jamais un texte.
- **Elle part à la sortie de session** (`DependencyContainer.resetInMemoryAccountState`),
  pour tout compte qui ne garde pas de session sur l'appareil
  (`AuthManager.hasPreservedSession`). Changer de compte ne l'efface pas : le compte
  quitté retrouve ses langues en revenant.
- **La barre garde la langue envoyée là où son hôte le dit.**
  `UniversalComposerBar.languageAfterSend` vaut `.returnsToDeclared` partout, et
  `.keepsSent` dans la seule conversation : la langue confirmée à l'envoi, ou choisie
  à la pastille, reste pour le message suivant. Une autre langue reconnue se demande
  toujours ; une détection ne s'applique jamais en silence (#26317).
- **L'ouverture ne lit plus le clavier ni `preferredContentLanguages`** : la
  conversation sort des sites de composition de `ReaderPrismReadingSurfacesGuardTests`
  (#26463 est soldée pour ce site). `ConversationViewRules.defaultComposeLanguage`
  est retirée, son seul appelant étant cette ouverture.
- **Une rédaction en cours garde sa langue** : au retour sur l'écran, la loi ne
  rejoue que si le champ est vide et qu'aucune édition n'est ouverte.
- **La pastille nomme la langue en cours, même hors de sa sélection rapide.**
  `LanguageOption.shown(for:among:)` rend l'option de la liste, sinon la langue du
  catalogue elle-même, et `LanguageOption.choices(_:current:)` la pose en tête du
  menu. Avant, une langue confirmée à l'envoi hors des dix de la liste (le russe, le
  hindi, le turc) s'affichait sous le code de la première ; cela ne durait que le
  temps d'un envoi, et la mémoire l'aurait rendu permanent.

### Écarté

- Effacer toute la mémoire à chaque sortie de session : le changement de compte passe
  par le même puits, et il ferait perdre ses langues à un compte qui reste connecté.
- Une politique d'après-envoi déduite du `mode` de la barre : le mode dit quelles
  portes s'allument, pas ce que l'hôte retient. Garder la langue envoyée n'a de sens
  que chez l'hôte qui l'écrit en mémoire, et c'est lui qui le déclare.
- Écrire la mémoire depuis la barre : elle ne connaît ni la conversation ni le compte.
