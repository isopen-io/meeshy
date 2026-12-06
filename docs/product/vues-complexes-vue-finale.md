# Vues complexes : la vue finale du rail de sections

> **La cible que web (`apps/web`), Android natif (`apps/android`) et iOS (`apps/ios` + `packages/MeeshySDK`) doivent atteindre pour toute vue qui empile plusieurs sections dans une même liste.** Décision de l'utilisatrice du 2026-12-04, prise sur la maquette de la vue Amis. Issue : #21605. Contexte : #21317, #21586 à #21590. Toute évolution d'une vue complexe se lit contre ce fichier. Une directive postérieure le supplante, et c'est alors l'issue fermée qui fait foi.

- Maquette d'origine : un artifact de design, https://claude.ai/artifact/LjfaoUnuyLYRsfnYjUHCp6 (planches 2 à 4). Le fichier du dépôt fait foi, jamais une URL.
- **Pas de captures.** Cette planche n'a ni dossier `vues/` ni image. Chaque vue est décrite en texte : ses sections, ses puces, ce qui ne paraît que sous « Tout ». Une clause que seul un écran allumé peut dire se rend `indetermine`.
- L'état d'avancement ne figure pas ici : il vit dans les issues.

**Conformité = disposition, hiérarchie, états, gestes et règles.** Les polices, rayons et teintes viennent du design system de chaque plateforme. Une vue complexe est une vue dont la liste empile au moins trois sections titrées.

## Les lois

1. **Le rail est sous la recherche, au-dessus de la liste.**
   - L'ordre vertical est : en-tête, barre de recherche, rail de puces, liste.
   - Le rail ne défile pas avec la liste : il reste sous la recherche.
   - Une vue n'a qu'un rail de sections.
2. **« Tout » est la première puce et l'état par défaut.**
   - « Tout » affiche toutes les sections, section par section, comme une liste unique : chaque section garde son titre.
   - « Tout » n'a pas de compte.
3. **Toucher une puce n'affiche QUE sa section.**
   - Les autres sections ne sont plus dessinées, ni leur titre.
   - Ce qui n'appartient à aucune section (tuiles, cartes d'en-tête de liste) ne paraît que sous « Tout ». Chaque vue le nomme.
4. **Une seule puce est active à la fois.**
   - Le mode de la rangée est le choix unique : `MeeshyChipRowMode.single` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:8`). Retoucher la puce active ne change rien (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:170`).
   - Il y a toujours une puce active : « Tout » ou une section.
5. **L'ordre des puces est l'ordre des sections.** Après « Tout », les puces se suivent comme les sections se suivent dans la liste sous « Tout ».
6. **Le compte est dans la puce, quand la section en a un.**
   - Il suit le libellé : « À répondre · 2 ». Une section sans compte a une puce sans compte (« Suggestions », « Pour monter »).
   - Au-delà de 99, la puce écrit « 99+ ». C'est la loi du compte du kit, jamais un `min` local : iOS `MeeshyBadgeCount.text` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyBadgeRecipe.swift:46`), web `meeshyBadgeCountText` (`apps/web/src/components/kit/meeshy-badge-recipe.ts:54`), Android `MeeshyBadgeCount.text` (`apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyBadgeRecipe.kt:71`).
   - La puce du kit ne porte pas de champ de compte : l'hôte compose le titre, déjà traduit (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:103`).
   - Le compte de la puce et le compte du titre de section sont le même nombre.
7. **Une section vide n'a ni section ni puce.**
   - La section ne se dessine pas, ni son titre, ni un état vide (déjà vrai pour la liste : `apps/ios/Meeshy/Features/Contacts/FriendsSectionList.swift:6`).
   - Sa puce n'est pas dans le rail.
8. **Le rail défile horizontalement, sans barre visible, et ramène la puce active dans le champ.**
   - Disposition `scroll` de la rangée du kit (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:17`).
   - Aucune barre de défilement : iOS `MeeshyFadingScrollView` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyScrollEdges.swift:113`), web `scrollbar-width: none` (`apps/web/src/styles/kit-chip-row.css:42`).
   - La puce active est ramenée dans le champ à l'apparition et à chaque changement : iOS `packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:168`, Android `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyChipRow.kt:162`, web `apps/web/src/components/kit/meeshy-chip-row.tsx:312`. `revealsSelection` reste à sa valeur par défaut.
   - Sous « réduire les animations », le retour dans le champ est immédiat (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:170`).
9. **La recherche remplace les sections.** C'est ce que le code de la vue Amis fait déjà, sur les trois plateformes.
   - À partir de deux caractères, les résultats prennent la place des sections : iOS `apps/ios/Meeshy/Features/Contacts/PeopleDiscoveryView.swift:102` et `apps/ios/Meeshy/Features/Contacts/DiscoverViewModel.swift:25`, web `apps/web/src/routes/discover.tsx:512`, Android `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsTab.kt:196`.
   - La recherche ne filtre donc pas dans la puce courante : elle porte sur toute la vue.
   - Effacer la recherche rend les sections, avec la puce qui était active.
10. **La sélection est gardée au retour dans la vue, et remise à « Tout » à une nouvelle ouverture.**
    - Retour = revenir à la vue depuis un écran qu'elle a ouvert (profil, conversation, feuille).
    - Nouvelle ouverture = entrer dans la vue par sa porte (bouton d'en-tête, tuile, lien).
11. **Le rail est accessible.**
    - Cible tactile : 44 pt au moins sur iOS et web, 48 dp sur Android. La capsule reste compacte, la cible déborde (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:63`, `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyChipRowRule.kt:64`).
    - Le rail est un groupe nommé pour le lecteur d'écran (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:88`) ; le nom est obligatoire (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:57`).
    - Chaque puce annonce son rôle et son état sélectionné. Le compte est lu avec le libellé, et le vrai nombre est dit au-delà de 99.
    - Sur le web, le rail est un seul arrêt de tabulation ; les flèches passent d'une puce à l'autre (`apps/web/src/components/kit/meeshy-chip-row-rule.ts:191`).
    - En RTL, « Tout » est à droite et le rail défile vers la gauche ; les flèches du clavier s'inversent (`apps/web/src/components/kit/meeshy-chip-row.tsx:168`).
12. **Sept langues.** Chaque libellé de puce et le nom du rail existent en anglais, français, espagnol, allemand, italien, portugais et arabe (les sept dossiers de `apps/android/feature/contacts/src/main/res/`). Aucune chaîne n'est fabriquée dans le composant.
13. **Même vocabulaire et même ordre sur les trois plateformes.** Une puce absente d'une plateforme l'est parce que sa section n'y existe pas, et la vue le dit.
14. **Le rail est la rangée de puces du kit (K04), jamais un rail local.**
    - iOS : `MeeshyChipRow`, `packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:21`.
    - Web : `MeeshyChipRow`, `apps/web/src/components/kit/meeshy-chip-row.tsx:261`.
    - Android : `MeeshyChipRow`, `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshyChipRow.kt:68`.
    - Réglages : mode `single`, disposition `scroll`, surface du thème (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:30`).
    - La sélection appartient à l'hôte : la rangée ne garde rien (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:7`).
    - Sans puce, la rangée ne rend rien, ni hauteur ni marge (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:85`).
    - Les rails locaux ne servent pas au rail de sections : `ContactsFilterChip` (`apps/ios/Meeshy/Features/Contacts/ContactsShared.swift:282`), `ThemedFilterChip` (`apps/ios/Meeshy/Features/Main/Views/ConversationListHelpers.swift:599`), `CallFilterRail` (`apps/web/src/routes/calls-parts.tsx:134`), le `FilterChip` Material (`apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/ContactsListTab.kt:282`).
    - Le titre d'une section reste l'en-tête de section du kit : iOS `MeeshySectionHeader` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshySectionHeader.swift:14`), Android `MeeshySectionHeader` (`apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshySectionHeader.kt:57`).
15. **Pas de rail quand la vue n'est pas complexe.**
    - Moins de trois sections : pas de rail.
    - Des sections qui ne sont pas des parties d'une même liste : pas de rail. Exemples : des pages (les faces du profil), une navigation (les réglages), des filtres qui se composent (la liste des conversations).

## La vue Amis v2

Cahier des charges validé par la porteuse produit le 2026-12-06 (#22496). Le détail suit dans ce lot.

## Les vues

### Les trois vues de la maquette

**V1 · Amis**

- Sections, dans l'ordre : À répondre, Jouer, Suggestions, Du nouveau, En attente.
- Puces : « Tout · À répondre · 2 · Jouer · 2 · Suggestions · Du nouveau · 3 · En attente · 1 ».
- Sous « Tout » seulement : trois tuiles « Mon réseau » (Amis, Cercles, Carnet), en tête de liste. Amis ouvre V2, Cercles ouvre V3, Carnet ouvre V2. Sur le web, la tuile Carnet est absente (pas de carnet dans un navigateur, #21589).
- « Jouer » est absente quand elle est vide et quand le joueur a coupé le jeu (#21590) : sa puce aussi (loi 7).
- iOS : `apps/ios/Meeshy/Features/Contacts/PeopleDiscoveryView.swift` (la vue, recherche à la ligne 77), `apps/ios/Meeshy/Features/Contacts/FriendsSectionList.swift` (les sections), `apps/ios/Meeshy/Features/Contacts/FriendsSections.swift` (la règle pure des sections).
- Web : `apps/web/src/routes/discover.tsx` (sections à la ligne 456), `apps/web/src/routes/discover-parts.tsx` (`FriendsSection`, ligne 137).
- Android : `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsTab.kt` (sections à la ligne 209), `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsSections.kt`.

**V2 · Mes amis**

- Sections, dans l'ordre : Sur Meeshy, Carnet sur Meeshy, À inviter.
- Puces : « Tout · Sur Meeshy · 42 · Carnet sur Meeshy · 17 · À inviter · 111 ».
- Sous « Tout » seulement : rien de nommé par la maquette.
- iOS : `apps/ios/Meeshy/Features/Contacts/ContactsListTab.swift` (rail local à la ligne 44, `ContactFilter` dans `apps/ios/Meeshy/Features/Contacts/ContactsShared.swift:61`), `apps/ios/Meeshy/Features/Contacts/PhonebookListView.swift` (filtres « Sur Meeshy » et « À inviter », lignes 105 à 115).
- Web : aucun écran ne liste mes amis aujourd'hui ; il est à créer (#21589). Le carnet n'existe pas sur le web.
- Android : `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/ContactsListTab.kt` (rail local à la ligne 270).

**V3 · Mes cercles**

- Sections, dans l'ordre : Montées, Sang, Proches, Amis, Connaissances, Pour monter.
- Puces : « Tout · Montées · 1 · Sang · 2 · Proches · 6 · Amis · 34 · Connaissances · 11 · Pour monter ».
- Sous « Tout » seulement : rien de nommé par la maquette (voir Q7).
- iOS : `apps/ios/Meeshy/Features/Contacts/CirclesTab.swift` (liste à la ligne 94, « Demandes de montée » à la ligne 176, sections par niveau à la ligne 102), `apps/ios/Meeshy/Features/Contacts/CirclesViewModel.swift`.
- Web : `apps/web/src/routes/discover-circles.tsx` (liste à la ligne 194, demandes à la ligne 213), `apps/web/src/routes/discover-circles-parts.tsx`.
- Android : `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/circles/CirclesTab.kt` (lignes 121 à 165).
- Aucune des trois plateformes ne porte aujourd'hui de section « Pour monter » ni de champ de recherche dans cette vue.

### Vues candidates : le principe s'applique

**C1 · Notifications**

- Empile : une liste de notifications, partagée en onze catégories après « Tout » (`packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationCategory.swift:23`). Un rail de catégories existe déjà, « Tout » en premier.
- iOS : `packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationListScreen.swift:107`, `apps/ios/Meeshy/Features/Notifications/NotificationListView.swift`.
- Web : `apps/web/src/routes/notifications.tsx:226`.
- Android : `apps/android/feature/notifications/src/main/kotlin/me/meeshy/app/notifications/NotificationCategoryChips.kt:51`.
- Verdict : `s'applique`. Les catégories sont plus de trois parties d'une même liste, et le rail a déjà la forme voulue ; deux points restent ouverts (Q8).

### Vues candidates : le principe ne s'applique pas

**C2 · Journal d'appels**

- Empile : une liste, deux puces (Tous, Manqués) et une bascule Vidéo qui se compose avec elles.
- iOS : `apps/ios/Meeshy/Features/Contacts/CallsTab.swift:63`. Web : `apps/web/src/routes/calls.tsx:221`, `apps/web/src/routes/calls-parts.tsx:134`. Android : `apps/android/feature/calls/src/main/kotlin/me/meeshy/app/calls/CallHistoryControls.kt:86`.
- Verdict : `ne s'applique pas`. Moins de trois sections, et la bascule Vidéo est un filtre qui se compose, pas une section.

**C3 · Liste des conversations**

- Empile : une liste, sous une rangée de filtres composés (un appui pose, un second retire).
- iOS : `apps/ios/Meeshy/Features/Main/Views/ConversationListView+FilterChips.swift:13`. Web : `apps/web/src/components/list-filter-chips.tsx:25`, `apps/web/src/routes/conversations.tsx:724`. Android : `apps/android/feature/conversations/src/main/kotlin/me/meeshy/app/conversations/ConversationFilterBar.kt:52`.
- Verdict : `ne s'applique pas`. Les filtres se cumulent : ce ne sont pas des sections, et la loi 4 exclut plusieurs puces actives.

**C4 · Favoris**

- Empile : une liste, filtre Tout, Publications, Réels.
- iOS : `apps/ios/Meeshy/Features/Main/Views/BookmarksView.swift:42`. Web : `apps/web/src/routes/bookmarks.tsx:195`. Android : `apps/android/feature/feed/src/main/kotlin/me/meeshy/app/feed/BookmarksScreen.kt`.
- Verdict : `ne s'applique pas`. Deux sections seulement.

**C5 · Profil**

- Empile : deux faces, Vitrine et Actions, en pages.
- iOS : `apps/ios/Meeshy/Features/Profile/Faces/ProfileFace.swift:8`, `apps/ios/Meeshy/Features/Profile/Views/ProfileView.swift:477`. Web : `apps/web/src/components/profile-tabs.tsx:65`. Android : `apps/android/feature/profile/src/main/kotlin/me/meeshy/app/profile/ProfileFaceBar.kt`.
- Verdict : `ne s'applique pas`. Ce sont des pages, pas les parties d'une liste, et il y en a deux.

**C6 · Réglages**

- Empile : des blocs de réglages et des portes vers des écrans.
- iOS : `apps/ios/Meeshy/Features/Settings/Views/SettingsView.swift`. Web : `apps/web/src/routes/settings.tsx`. Android : `apps/android/feature/settings/src/main/kotlin/me/meeshy/app/settings/SettingsScreen.kt:232`.
- Verdict : `ne s'applique pas`. Les réglages sont une navigation, pas une liste filtrable.

**C7 · Détail d'une communauté**

- Empile : deux onglets, canaux et publications (`apps/web/src/routes/community-tabs.tsx:17`).
- iOS : `apps/ios/Meeshy/Features/Community/CommunityDetailView.swift:55`. Web : `apps/web/src/routes/community-tabs.tsx:47`. Android : `apps/android/feature/community/src/main/kotlin/me/meeshy/app/community/CommunityDetailScreen.kt:536`.
- Verdict : `ne s'applique pas`. Deux onglets de nature différente, pas trois sections d'une liste.

**C8 · Liste des communautés**

- Empile : une liste simple, avec une recherche.
- iOS : `apps/ios/Meeshy/Features/Community/CommunityListView.swift`. Web : `apps/web/src/routes/communities.tsx`. Android : `apps/android/feature/community/src/main/kotlin/me/meeshy/app/community/CommunityListScreen.kt:222`.
- Verdict : `ne s'applique pas`. Aucune section titrée n'y a été trouvée.

**C9 · Progression du jeu**

- Empile : un hub dont les blocs ouvrent des pages (badges, défis, succès : `packages/MeeshySDK/Sources/MeeshySDK/Models/ProgressionLayout.swift:17`).
- iOS : `apps/ios/Meeshy/Features/Profile/Views/ProgressionHub.swift`. Web : `apps/web/src/routes/progression.tsx`, `apps/web/src/routes/progression-shell.tsx`. Android : `apps/android/feature/game/src/main/kotlin/me/meeshy/app/game/progression/ProgressionScreen.kt`.
- Verdict : `ne s'applique pas`. Chaque bloc est une porte vers sa page : c'est une navigation.

**C10 · À proximité**

- Empile : une bascule de section réservée au staff et une bascule de mode.
- iOS : `apps/ios/Meeshy/Features/Main/Views/NearbyDiscoveryView.swift:284`. Web : aucun écran trouvé. Android : `apps/android/feature/feed/src/main/kotlin/me/meeshy/app/feed/NearbyScreen.kt`.
- Verdict : `ne s'applique pas`. Moins de trois sections pour un compte ordinaire.

### Vues candidates : à trancher

**C11 · Recherche globale**

- Empile : trois onglets de résultats, Messages, Publications, Personnes, sans « Tout ».
- iOS : `apps/ios/Meeshy/Features/Main/Views/GlobalSearchView.swift:136`. Web : `apps/web/src/components/global-search-screen.tsx:135`. Android : `apps/android/feature/conversations/src/main/kotlin/me/meeshy/app/conversations/GlobalSearchChrome.kt:137`.
- Verdict : `à trancher`. Trois familles de résultats d'une même recherche, mais d'objets différents (Q9).

**C12 · Mes stories**

- Empile : quatre onglets sur iOS, publiées, file, brouillons, archive.
- iOS : `apps/ios/Meeshy/Features/Stories/Views/MyStoriesView.swift:318`. Web : `apps/web/src/routes/stories-mine.tsx` (aucun onglet trouvé). Android : `apps/android/feature/stories/src/main/kotlin/me/meeshy/app/stories/MyStoriesChrome.kt:111`.
- Verdict : `à trancher`. Quatre états d'un même objet, mais chaque onglet a ses gestes propres et le web n'a qu'une liste (Q10).

**C13 · Mes liens**

- Empile : trois sections, mes adresses, liens créés, liens arrêtés.
- iOS : `apps/ios/Meeshy/Features/Profile/Faces/ProfileLinksFaceSections.swift` (lignes 20, 106, 190), `apps/ios/Meeshy/Features/Links/Views/LinksHubView.swift`. Web : `apps/web/src/routes/links.tsx`. Android : `apps/android/feature/conversations/src/main/kotlin/me/meeshy/app/conversations/links/LinksHubScreen.kt:59`.
- Verdict : `à trancher`. Trois sections empilées, mais les adresses et les liens ne sont pas le même objet (Q11).

**C14 · Médias d'une conversation**

- Empile : sept genres de contenu (`packages/MeeshySDK/Sources/MeeshySDK/Models/ConversationMediaKind.swift:13`), un rail de puces de genre, sans « Tout ».
- iOS : `apps/ios/Meeshy/Features/Main/Components/MediaHub/ConversationMediaHubView.swift:109`. Web : `apps/web/src/components/conversation-media-hub.tsx`. Android : `apps/android/feature/chat/src/main/kotlin/me/meeshy/app/chat/mediahub/MediaHubCells.kt`.
- Verdict : `à trancher`. Sept parties d'un même fonds, mais des grilles de formes différentes qu'un « Tout » devrait empiler (Q12).

## Questions ouvertes

Aucune n'est décidée ici. Chacune devient une issue `décision-produit`, et ses clauses n'entrent dans aucun lot.

- **Q1 · Le rail pendant la recherche.** Quand les résultats remplacent les sections (loi 9), le rail reste-t-il visible, se grise-t-il, ou sort-il ?
- **Q2 · La recherche de « Mes amis ».** Sur iOS, elle filtre la liste sur place (`apps/ios/Meeshy/Features/Contacts/ContactsListViewModel.swift:43`), elle ne remplace pas les sections. La loi 9 vaut-elle aussi pour V2, ou la recherche y filtre-t-elle dans la puce courante ?
- **Q3 · La puce active dont la section se vide.** Je réponds à la dernière demande sous « À répondre » : la vue revient-elle à « Tout », ou montre-t-elle un état vide ?
- **Q4 · Le rail quand il reste moins de trois sections non vides.** Les sections vides retirées (loi 7), le rail se pose-t-il encore avec « Tout » et une ou deux puces ?
- **Q5 · Les anciens liens vers une section.** Un lien qui visait une section (`apps/web/src/routes/discover.tsx:433`, `apps/ios/Meeshy/Features/Contacts/CirclesTab.swift:18`) active-t-il sa puce, ou place-t-il la liste sur la section sous « Tout » ?
- **Q6 · « Mes amis » sur le web et les filtres actuels.** Sans carnet, le web n'aurait qu'une section : le rail y est-il posé ? Et que deviennent les filtres En ligne, Hors ligne et Affiliés d'iOS (`apps/ios/Meeshy/Features/Contacts/ContactsShared.swift:61`), absents de la maquette ?
- **Q7 · « Mes cercles » : recherche et hors-section.** La vue n'a pas de champ de recherche : en gagne-t-elle un, ou le rail se pose-t-il sous l'en-tête ? L'introduction et la carte des positions (`apps/ios/Meeshy/Features/Contacts/CirclesTab.swift:100`) ne paraissent-elles que sous « Tout » ?
- **Q8 · Notifications (C1).** Sous « Tout », la liste reste-t-elle chronologique ou passe-t-elle section par section ? « Non lues » est un état, pas une section : reste-t-elle une puce ? Le web replie des catégories dans un menu (`apps/web/src/routes/notifications.tsx:226`) : toutes passent-elles dans le rail ?
- **Q9 · Recherche globale (C11).** Les trois onglets deviennent-ils un rail avec « Tout » ?
- **Q10 · Mes stories (C12).** Les quatre onglets deviennent-ils un rail avec « Tout », sur les trois plateformes ?
- **Q11 · Mes liens (C13).** Adresses, liens créés et liens arrêtés sont-ils les sections d'une même liste ?
- **Q12 · Médias d'une conversation (C14).** Le rail de genres gagne-t-il un « Tout » qui empile les sept genres ?
- **Q13 · La sémantique lue.** La rangée du kit sait se dire comme un choix ou comme des onglets (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:23`). Laquelle pour le rail de sections ?

## Pour les agents qui alignent une vue

- **Lire ce fichier avant de toucher une vue complexe.** Un écart avec une loi est un défaut à corriger, ou une décision à demander dans une issue `décision-produit`. Il ne se tranche jamais en silence.
- Le rail est `MeeshyChipRow` du kit sur les trois plateformes (loi 14). Ne pas écrire de rail local, ne pas étendre `ContactsFilterChip` ni un `FilterChip` Material.
- Le compte passe par la loi du compte du kit (loi 6), le titre de section par `MeeshySectionHeader`. Les libellés de puce sont ceux des titres de section, dans les sept langues.
- Les sections se calculent par une règle pure et testable, comme `FriendsSections.resolve` (`apps/ios/Meeshy/Features/Contacts/FriendsSections.swift:20`) : les puces en dérivent, une section vide n'en produit pas.
- La sélection appartient à l'hôte de la vue, pas à la rangée. Elle vit aussi longtemps que la vue dans la pile (loi 10).
- Une loi qui touche une plateforme touche les trois. L'ordre de travail est iOS, puis Android, puis le web sur demande.
- Une vue marquée `à trancher` ou visée par une question ouverte n'est pas alignée avant la décision.
- La conformité se relève par `.claude/workflows/meeshy-conformite-vues.js` (mode d'emploi dans le `.md` voisin), avec `planche` = ce fichier.
