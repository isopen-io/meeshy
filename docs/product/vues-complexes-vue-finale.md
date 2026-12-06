# Vues complexes : la vue finale du rail de sections

> **La cible que web (`apps/web`), Android natif (`apps/android`) et iOS (`apps/ios` + `packages/MeeshySDK`) doivent atteindre pour toute vue qui empile plusieurs sections dans une même liste.** Décision de l'utilisatrice du 2026-12-04, prise sur la maquette de la vue Amis. Issue : #21605. Contexte : #21317, #21586 à #21590. **Le 2026-12-06, la porteuse produit a validé la vue Amis v2** (cahier des charges et maquette) : le § « La vue Amis v2 » la décrit, et V1 à V3 la suivent (#22496). Toute évolution d'une vue complexe se lit contre ce fichier. Une directive postérieure le supplante, et c'est alors l'issue fermée qui fait foi.

- Maquette : un artifact de design, https://claude.ai/artifact/LjfaoUnuyLYRsfnYjUHCp6. Cinq planches : « 1 · Chats : le bouton Amis », « 2 · Amis : s'ouvre sur Amis », « 2b · Appui long sur un ami : l'aperçu », « 3 · Carnet », « 4 · Cercles : mes liens par proximité ». Le fichier du dépôt fait foi, jamais une URL.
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
   - Une vue peut nommer une autre puce d'ouverture, et le dit. Seule la vue Amis le fait : elle s'ouvre sur « Amis » (V1).
3. **Toucher une puce n'affiche QUE sa section.**
   - Les autres sections ne sont plus dessinées, ni leur titre.
   - Ce qui n'appartient à aucune section (tuiles, cartes d'en-tête de liste) ne paraît que sous « Tout ». Chaque vue le nomme.
4. **Une seule puce est active à la fois.**
   - Le mode de la rangée est le choix unique : `MeeshyChipRowMode.single` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:8`). Retoucher la puce active ne change rien (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:174`).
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
   - À partir de deux caractères, les résultats prennent la place des sections : iOS `apps/ios/Meeshy/Features/Contacts/PeopleDiscoveryView.swift:162` et `apps/ios/Meeshy/Features/Contacts/DiscoverViewModel.swift:29`, web `apps/web/src/routes/discover.tsx:560`, Android `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsTab.kt:231`.
   - La recherche ne filtre donc pas dans la puce courante : elle porte sur toute la vue.
   - Effacer la recherche rend les sections, avec la puce qui était active.
10. **La sélection est gardée au retour dans la vue, et remise à sa puce d'ouverture à une nouvelle ouverture** (« Tout », ou celle que la vue nomme : loi 2).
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
    - Les puces à poser et la puce active viennent de la règle pure du kit : iOS `MeeshySectionRail` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshySectionRailRule.swift:31`), Android `SectionRail` (`apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/rail/SectionRail.kt:54`). Le web n'en a pas encore (G1).
    - Sans puce, la rangée ne rend rien, ni hauteur ni marge (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRow.swift:85`).
    - Les rails locaux ne servent pas au rail de sections : `ContactsFilterChip` (`apps/ios/Meeshy/Features/Contacts/ContactsShared.swift:357`), `ThemedFilterChip` (`apps/ios/Meeshy/Features/Main/Views/ConversationListHelpers.swift:598`), `CallFilterRail` (`apps/web/src/routes/calls-parts.tsx:144`), le `FilterChip` Material (sorti de « Mes amis » sur Android avec les filtres En ligne et Hors ligne).
    - Le titre d'une section reste l'en-tête de section du kit : iOS `MeeshySectionHeader` (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshySectionHeader.swift:14`), Android `MeeshySectionHeader` (`apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/kit/MeeshySectionHeader.kt:57`).
15. **Pas de rail quand la vue n'est pas complexe.**
    - Moins de trois sections : pas de rail.
    - Des sections qui ne sont pas des parties d'une même liste : pas de rail. Exemples : des pages (les faces du profil), une navigation (les réglages), des filtres qui se composent (la liste des conversations).

## La vue Amis v2

Cahier des charges validé par la porteuse produit le 2026-12-06 (#22496). Il fixe la vue Amis (V1), l'aperçu d'un ami, le Carnet (V2), les Cercles (V3) et la pastille du bouton Amis. Les identifiants A1 à H2 sont ceux du cahier : un lot les cite, un audit les vérifie. Lots : iOS #22468, Android #22466, web #22495.

**La règle d'or.**

- Rester fidèle au kit Meeshy : réemployer ses composants (iOS `MeeshyUI` dans `packages/MeeshySDK`, Android `sdk-ui`, web `apps/web/src/components`). Pas de composant local quand le kit en a un.
- **Un élément ne paraît que si sa donnée est servie.** Donnée absente, élément absent : rien n'est deviné, aucune place n'est réservée.
- Libellés courts, aucune phrase d'explication dans une ligne.

### A · La ligne d'ami

Dans la section « Amis » de la vue Amis, et dans toute liste d'amis acceptés (« Mes amis » compris). Maquette : planche 2.

- **A1 · L'avatar complet du kit**, 44 pt : iOS `MeeshyAvatar`, contexte `.userListItem` (`packages/MeeshySDK/Sources/MeeshyUI/Primitives/MeeshyAvatar.swift:36`). Il porte :
  - le contour décoratif équipé (`profileDecor.avatarRing`) ;
  - l'humeur, en haut à droite ;
  - la présence, en bas à droite : vert en ligne ou récent, orange absent, **rien hors ligne** (`AvatarPresenceDot.resolve`, `packages/MeeshySDK/Sources/MeeshyUI/Theme/PresenceStyle.swift:68`) ;
  - la pastille du cercle, en bas à gauche : le glyphe du niveau sur `brandPrimary` (`AvatarCircleBadge`, `packages/MeeshySDK/Sources/MeeshyUI/Primitives/AvatarCircleBadge.swift:27`). Hors cercle (Public, ou rien de servi), pas de pastille.
- **A2 · La batterie.** Une capsule sombre au coin HAUT GAUCHE de l'avatar, seulement pendant un épisode servi.
  - Sur `dev`, le niveau rendu par une réponse à « Tu as la charge ? » (Q15) est rangé comme un état servi et se peint aussi, jusqu'à son expiration (`BatteryAskBattery.readerState`, `packages/MeeshySDK/Sources/MeeshySDK/Relations/BatteryAsk.swift:45`).
  - Teinte selon la phase : orange faible, rouge critique ou éteint, vert en charge (`BatteryGlyph.tint`, `apps/ios/Meeshy/Features/Battery/BatteryGlyph.swift:37`). Un niveau rendu hors épisode au-dessus du seuil bas est vert.
  - Le niveau s'écrit dans l'icône, sans « % » (spec « Tu as la charge ? » § 3, `apps/ios/Meeshy/Features/Battery/BatteryGlyph.swift:7`).
  - iOS la pose par `AvatarBatteryOverlay` (`apps/ios/Meeshy/Features/Battery/BatteryGlyph.swift:100`) et `BatteryLiveGlyph` ; Android par `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/battery/`.
- **A3 · L'écoute en cours : l'orbite.** Le texte tourne AUTOUR de l'avatar, au-delà de l'anneau de story, sans le couvrir. C'est l'orbite du kit iOS (#19854), qui a remplacé le bandeau du bas (#16755) : `AvatarListeningOrbit` (`packages/MeeshySDK/Sources/MeeshyUI/Primitives/AvatarListeningOrbit.swift:52`).
  - Géométrie (`AvatarListeningOrbitLayout`, même fichier, ligne 10) : police = max(8, arrondi(avatar × 0,17)) ; rayon = avatar / 2 + 3 + 2,5 + 1,5 + police / 2.
  - Un tour en 14 s. 12 % du tour reste vide entre la fin et le début. Un texte trop long se termine par « … ».
  - Encre `indigo700`, `indigo100` en mode sombre.
  - Sous Réduire les animations : immobile, le début en haut.
  - Décorative pour le lecteur d'écran : la phrase « En ce moment : … » passe dans le libellé de la ligne (A9).
  - Le texte : la CATÉGORIE pour un Proche (« 🎵 Écoute de la musique », « 🎬 Regarde une vidéo », « 🧭 Navigue »), « titre · origine » pour un Sang, tel que la passerelle le sert. Règle : `ListeningBandText.band` (`apps/ios/Meeshy/Features/Listening/ListeningBand.swift:29`), source : `ListeningCenter` (`apps/ios/Meeshy/Features/Listening/ListeningCenter.swift`). Même logique que sur la carte.
  - L'avatar de la ligne garde la marge de l'orbite : elle ne chevauche pas le nom.
    - À 44 pt : police 8, rayon 33, carré de l'orbite 82 pt (`AvatarListeningOrbitLayout.side`), soit 19 pt autour de l'avatar.
    - Maquette : une ligne qui écoute s'ouvre à 18 pt au-dessus et au-dessous de l'avatar (10 sinon), et 20 pt le séparent du nom.
- **A4 · La flamme d'amitié**, à côté du nom.
  - Une pastille ambre : le glyphe flamme et le nombre de jours de série. Maquette : fond amber-100, texte amber-800 ; la teinte vient du kit de chaque plateforme.
  - SEULEMENT si une série est en cours. C'est la règle de l'en-tête de conversation, `HeaderFlameVisibility.hasRunningStreak` (`apps/ios/Meeshy/Features/Main/Views/ConversationHeaderFlame.swift:81`), sur l'instantané relu au jour du lecteur (`ConversationEngagementSnapshot.forDay`, `packages/MeeshySDK/Sources/MeeshySDK/Models/ConversationEngagementSnapshot.swift:33`).
  - La donnée : `streakDays` de l'instantané d'engagement de la conversation DIRECTE avec cet ami. Android : `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/ConversationEngagementSnapshot.kt`, `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/chrome/ConversationEngagementPill.kt`. Web : `apps/web/src/components/header-flame.tsx`.
  - Chaque ami se relie à sa conversation directe depuis le cache existant, **sans requête par ligne**.
  - Lue « Flamme de N jours ».
- **A5 · Ligne 2 :** « @pseudo ».
- **A6 · Ligne 3, le détail**, éléments séparés par « · » :
  - le type de lien : glyphe et nom du niveau (Sang, Proche, Ami, Connaissance) ;
  - la distance, SEULEMENT pour un Sang qui la partage : « à 3,2 km », « tout près », avec le glyphe position (`BloodDistanceWording.line`, `apps/ios/Meeshy/Features/BloodDistance/BloodDistanceWording.swift:53`) ;
  - « Vu il y a … », SEULEMENT hors ligne.
- **A7 · Plus de texte « En ligne »** sur une ligne d'ami : le point vert le dit déjà.
  - « en ligne » reste dans le libellé d'accessibilité.
  - Les clés de catalogue devenues mortes se retirent.
  - Sur `dev` au 2026-12-06, le texte s'écrit encore : iOS `apps/ios/Meeshy/Features/Contacts/ContactsListTab.swift:363`, Android `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/ContactsListTab.kt:403`. Le web ne le met déjà que dans le libellé (`apps/web/src/routes/my-friends.tsx:328`).
  - Sur iOS, une clé morte rougit `apps/ios/scripts/check_localization.py` (direction 2).
- **A8 · À droite, les deux glyphes déjà livrés** (#22027, #22022) : la bulle « Écrire », et la caméra (toucher : appareil photo ; appui long : pièces jointes). Ne pas les casser.
- **A9 · Le libellé d'accessibilité de la ligne** dit : nom, cercle, présence, flamme, distance, batterie, écoute. Seulement ce qui est affiché.
  - Exemple de la maquette : « Inès Benali, cercle Sang, en ligne, flamme de 12 jours, à 3,2 km, batterie faible, en ce moment : Flowers · Spotify ».

### B · L'aperçu, à l'appui long sur une ligne d'ami

Maquette : planche 2b. Le geste : iOS `contextMenu` avec aperçu ; Android, aperçu au long press avec haptique ; web, appui long tactile ET clic droit.

L'aperçu reprend la logique de la fiche personne de la carte unifiée : `UnifiedMapPersonCard` (`apps/ios/Meeshy/Features/UnifiedMap/UnifiedMapPersonCard.swift:22`), `UnifiedMapPeopleCopy` (`apps/ios/Meeshy/Features/UnifiedMap/UnifiedMapPeopleCopy.swift`), `LocationMapCopy` (`apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapCopy.swift`).

- **B1 · L'aperçu.**
  - Une mini-carte, SEULEMENT si sa position m'est partagée : sa position (son avatar en repère, avec son orbite d'écoute), MA position, et le trait entre nous. Sans partage, pas de carte.
  - L'avatar complet (environ 56 pt, orbite comprise), le nom et la flamme (A4), « @pseudo ».
  - Cercle · lieu · fraîcheur : « Paris 11e · il y a 4 min » (`UnifiedMapPeopleCopy.whereAndWhen`, `apps/ios/Meeshy/Features/UnifiedMap/UnifiedMapPeopleCopy.swift:51`).
  - Les pastilles, seulement servies : la distance ; le déplacement (`LocationMotionGlyph`, `apps/ios/Meeshy/Features/SharedLocation/Map/LocationMotionGlyph.swift:7`) ; la batterie, « 18 % » (`UnifiedMapPeopleCopy.battery`, même fichier, ligne 46) ; l'écoute, en pastille contour.
- **B2 · Le menu**, dans cet ordre. Une action n'apparaît que si son geste existe pour cette personne.
  1. Voir le profil · Écrire · Appeler · Voir notre cercle, sous-titré du niveau (« Sang ») : le lien d'amitié, `OurCircleSheet` (`apps/ios/Meeshy/Features/Contacts/OurCircleSheet.swift:65`).
  2. Séparateur. Itinéraire, seulement avec une position (`LocationMapCopy.directions`, `apps/ios/Meeshy/Features/SharedLocation/Map/LocationMapCopy.swift:110`) · « Charge de la batterie », Sang seulement : c'est l'action existante « Demander un relevé », renommée (B3) · Renommer : l'action existante `FriendRenameMenu` (`apps/ios/Meeshy/Features/Contacts/ContactsListTab.swift:397`) déménage ici.
  3. Séparateur. Bloquer : destructif, par le flux existant.
- **B3 · « Demander un relevé » devient « Charge de la batterie », partout.**
  - Dans toutes les langues des catalogues : en « Battery charge », es « Carga de la batería », pt « Carga da bateria », de « Akkustand », it « Carica della batteria ». L'arabe suit dans son catalogue.
  - Les tests suivent le nouveau libellé. Aucun n'est désactivé.
  - Sur `dev`, le soir du 2026-12-06, ce bouton a déjà changé sur deux plateformes : la spec du même jour le remplace par « Tu as la charge ? » (Q15).
    - iOS : `BatteryAskWording.action`, clé `battery.ask.action` (`apps/ios/Meeshy/Features/Battery/BatteryAskSheet.swift:95`), posé par le profil (`apps/ios/Meeshy/Features/Battery/ProfileBatteryRow.swift:64`) et la fiche de la carte (`apps/ios/Meeshy/Features/UnifiedMap/UnifiedMapPersonCard.swift:229`). La clé `battery.pull.action` n'existe plus.
    - Web : `battery.ask.action`, dans chaque `apps/web/src/lib/interface-catalogs/catalog-battery-*.ts` (ligne 37), posé par `apps/web/src/components/battery-panel.tsx:207`. La clé `battery.pull.action` n'existe plus.
    - Android : `battery_pull` (« Demander un relevé », ligne 23 de chaque `apps/android/sdk-ui/src/main/res/values*/strings_batterie.xml`, posé par `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/battery/BatteryDetail.kt:60`) côtoie `battery_ask` (ligne 46, `apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/battery/BatteryAsk.kt:135`).

### C · L'index alphabétique

Sur la liste d'amis de la vue Amis quand la puce « Amis » est active, et sur les listes du Carnet (E2). Maquette : planches 2 et 3. Aucune plateforme ne le porte sur `dev` au 2026-12-06.

- **C1 · Le rail.** Vertical, à droite : A à Z, puis #. Il reste visible pendant le défilement. Une lettre sans entrée est plus pâle (`indigo300`) mais reste touchable : elle mène à la lettre suivante qui a des entrées ; après la dernière lettre remplie, à la dernière.
- **C2 · Le geste.** Glisser le doigt fait défiler jusqu'à la lettre. Une grosse bulle ronde indigo montre la lettre en cours. Une haptique légère marque chaque changement de lettre.
- **C3 · Le regroupement.** La liste se groupe par lettre, sous des en-têtes de lettre. Le tri suit la locale, accents repliés (É → E). Ce qui ne commence pas par une lettre va sous #.
- **C4 · Le masquage.** Le rail disparaît pendant une recherche, et quand la liste est trop courte pour défiler.
  - Le seuil : **12 entrées**. En deçà, la liste tient à peu près sur un écran de téléphone (une ligne d'ami fait 64 à 76 pt).
  - C'est une constante nommée de la règle pure, la même sur les trois plateformes, et ces deux conditions sont les seules.
- **C5 · L'accessibilité.** Un seul élément ajustable, « Index alphabétique » : incrément et décrément passent à la lettre suivante ou précédente, et la lettre est annoncée. Cible tactile d'au moins 44 pt de large (48 dp sur Android).

### D · La pastille du bouton Amis

Maquette : planche 1. Le bouton Amis des en-têtes Chats et Feed : iOS `FriendsHeaderButton` (`apps/ios/Meeshy/Features/Main/Views/FriendsHeaderButton.swift`), web `FriendsDoor` (`apps/web/src/components/friends-door.tsx:70`), Android `FriendsAttentionAnchor` (`apps/android/sdk-ui/src/main/kotlin/me/meeshy/ui/component/chrome/FriendsAttentionAnchor.kt:28`).

- **D1 · Le chiffre rouge** compte ce qui est à traiter : les demandes reçues et les montées de cercle.
  - Une montée de cercle proposée est une demande du cache des relations : elle y est déjà comptée (`FriendsAttention`, `packages/MeeshySDK/Sources/MeeshySDK/Game/FriendsAttention.swift:45` ; miroirs `packages/shared/utils/friends-attention.ts:43`, `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/game/FriendsAttention.kt:22`).
  - La passerelle l'écrit comme une demande `pending` de plus, avec son niveau visé (`targetLevel`, `services/gateway/src/routes/directory/friend-requests-core.ts:154`) ; iOS compte les demandes reçues en attente (`FriendshipCache.pendingReceivedCount`, `packages/MeeshySDK/Sources/MeeshySDK/Cache/FriendshipCache.swift:91`).
  - L'invitation en duo du jeu entre amis s'y ajoute (#21604).
  - Un témoin vérifie, sur chaque plateforme, que les deux sont comptées.
- **D2 · La flamme sans chiffre.** Quand rien n'est à traiter, une flamme ambre sans chiffre dit qu'au moins une flamme d'amitié est à tenir aujourd'hui. La règle se déduit de la donnée servie :
  - une flamme d'amitié est **à tenir** quand la conversation directe avec un ami a une série en cours (relue au jour du lecteur par `forDay`, `streakDays` > 0) et que son dernier geste crédité (`day`) date d'**hier** : aucun geste ne l'a encore entretenue aujourd'hui ;
  - le chiffre passe avant : sous lui, la flamme d'amitié ne se pose pas ;
  - la flamme du duo en cours (#21604) reste : c'est la même flamme sans chiffre ;
  - le libellé d'accessibilité dit la flamme à tenir.

### E · Le Carnet

Maquette : planche 3. Ouvert par le bouton Carnet de la vue Amis (V2). Le web n'a pas de Carnet (#21589).

- **E1 · « Synchroniser le répertoire »** passe dans l'EN-TÊTE : bouton de verre de 40, glyphe flèches circulaires. Il quitte la liste : sur iOS, c'est aujourd'hui un rond plein de 38 pt à côté de la recherche, au-dessus des filtres (`apps/ios/Meeshy/Features/Contacts/PhonebookListView.swift:51`, bouton à la ligne 78).
- **E2 · L'index alphabétique (C)** sur « Sur Meeshy » et « À inviter ».
- Déjà livré, à ne pas casser : la carte « Inviter par email », le rail, « Lui écrire », « Inviter » (iOS `FriendsContactsScreen`, `apps/ios/Meeshy/Features/Contacts/FriendsPanelSheet.swift:101`).

### F · Cercles et suggestions : Android rejoint iOS

Maquette : planches 2 (suggestions) et 4 (Cercles). iOS est la référence.

- **F1 · L'en-tête.** La phrase de tête « Tes liens, classés par proximité : plus le cercle est proche, plus la personne voit de toi. » (iOS `circles.intro`, `apps/ios/Meeshy/Features/Contacts/CirclesTab.swift:211`), et le bouton carte dans l'en-tête. Android écrit aujourd'hui une autre phrase (`circles_intro`, `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/circles/CirclesTab.kt:211`).
- **F2 · Une ligne par niveau :** pastille de couleur, ce que le niveau partage en une phrase (iOS `apps/ios/Meeshy/Features/Contacts/CirclesPresentation.swift:191`), avatars, chevron.
- **F3 · « Pour monter ».** « Prêt pour le niveau X », « Semaines d'affilée : n sur m », une jauge, « Il manque : … », et le bouton « Demander X ». Android a déjà ces libellés (`circles_progress_*`, `circles_action_request` : `apps/android/sdk-ui/src/main/res/values-fr/strings_circles.xml`).
- **F4 · Les suggestions**, section « Suggestions » de la vue Amis : carte vitrée teintée, raison (« Dans tes contacts », « 5 amis en commun »), drapeau, ville, langues, « Écrire », « Ajouter », et ✕ « Écarter ».

### G · Le web

- **G1 · La vue Amis web suit V1.**
  - Elle s'ouvre sur la puce « Amis », porte Cercles dans l'en-tête et « En attente » sous les amis.
  - Plus de tuiles « Mon réseau » (aujourd'hui `FriendsNetworkTiles`, posées par `apps/web/src/routes/discover.tsx:553`).
  - Ses lignes d'ami suivent A1 à A9, son aperçu B (clic droit et appui long), son index C, sa pastille D.
  - Le web n'a pas de Carnet.
- **G2 · L'écoute sur l'avatar web devient l'orbite.**
  - Le bandeau défilant (`ListeningMarquee`, `apps/web/src/components/listening-marquee.tsx:17`, posé par `apps/web/src/components/avatar.tsx:409`) laisse la place à l'ORBITE autour de l'avatar, comme iOS (#19854) : même géométrie (A3).
  - Pour tous les avatars qui affichent l'écoute.
  - Immobile sous `prefers-reduced-motion`.

### H · Partout

- **H1 ·** Toutes les langues du catalogue de chaque plateforme (sept au 2026-12-06 : fr, en, es, de, it, pt, ar ; le portugais est `pt-BR` sur iOS, `apps/ios/scripts/catalog_keys.py:14`). VoiceOver et TalkBack. Dynamic Type et échelle de police. Cibles de 44 pt (iOS, web) et de 48 dp (Android). Mode sombre.
- **H2 ·** Un test unitaire pur par règle : regroupement alphabétique et repli des accents, lettre suivante, visibilité de la flamme, ligne de détail, règle de la pastille, absence du texte « En ligne », géométrie de l'orbite, menu de l'aperçu selon les gestes disponibles.

## Les vues

### Les trois vues de la maquette

**V1 · Amis**

- Ouverte par le bouton Amis des en-têtes Chats et Feed (D).
- En-tête : retour, « Amis », puis trois boutons de verre : Cercles (V3), Carnet (V2, absent du web), « … » (personnes bloquées).
- Recherche : « Rechercher un utilisateur Meeshy ».
- Sections, dans l'ordre : À répondre, Amis, Suggestions.
- Puces : « Tout · À répondre · 2 · Amis · 42 · Suggestions ».
- **Puce d'ouverture : « Amis »** (loi 2), dès que sa section est remplie ; « Tout » si elle reste vide une fois chargée (iOS `FriendsSections.openingSelection`, `apps/ios/Meeshy/Features/Contacts/FriendsSections.swift:80` ; Android `SectionRail.opening`, `apps/android/core/model/src/main/kotlin/me/meeshy/sdk/model/rail/SectionRail.kt:82`).
- « Amis » : mes amis, rangés par lettre avec l'index (C), en lignes A. Puis, sous le sous-titre « En attente » et son compte, les demandes que j'ai envoyées : elles ne sont ni une section ni une puce. La puce « Amis » compte les amis seuls.
- « Suggestions » : les cartes F4.
- Plus de tuiles « Mon réseau » (#22027 iOS, #22022 Android ; le web les porte encore, G1).
- « Jouer » et « Du nouveau » (V1 du 2026-12-04, #21590) : la maquette v2 ne les dessine pas, et aucune plateforme ne les porte (`apps/ios/Meeshy/Features/Contacts/FriendsSections.swift:102`). Voir Q14.
- iOS : `apps/ios/Meeshy/Features/Contacts/PeopleDiscoveryView.swift` (en-tête à la ligne 73), `apps/ios/Meeshy/Features/Contacts/FriendsSectionList.swift` (les sections), `apps/ios/Meeshy/Features/Contacts/FriendsSections.swift` (la règle pure des sections).
- Web : `apps/web/src/routes/discover.tsx` (tuiles « Mon réseau » à la ligne 553), `apps/web/src/routes/discover-parts.tsx` (`FriendsNetworkTiles`, ligne 152).
- Android : `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsTab.kt`, `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/FriendsSections.kt`, en-tête `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/PeopleScreens.kt:61`.

**V2 · Carnet**

- Ouvert par le bouton Carnet de V1. Le web n'a pas de Carnet.
- En-tête : retour, « Carnet », « Synchroniser le répertoire » (E1).
- La carte « Inviter par email », entre l'en-tête et la recherche.
- Recherche : « Rechercher dans le répertoire ».
- Sections, dans l'ordre : Sur Meeshy, À inviter. Chacune est rangée par lettre, avec l'index (E2).
- Puces : « Tout · Sur Meeshy · 17 · À inviter · 111 ». La maquette écrit « Tous » (Q16).
- Lignes : « sur Meeshy · @pseudo » et « Lui écrire » ; « pas encore sur Meeshy » et « Inviter » (par SMS).
- iOS : `apps/ios/Meeshy/Features/Contacts/FriendsPanelSheet.swift` (`FriendsContactsScreen`, ligne 101), `apps/ios/Meeshy/Features/Contacts/PhonebookListView.swift` (rangée locale de filtres à la ligne 60, bouton de synchronisation à la ligne 78).
- Android : la porte Carnet, `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/PeopleScreens.kt:61`.

**« Mes amis » (V2 du 2026-12-04)**

- Les amis vivent désormais dans la section « Amis » de V1. L'écran reste servi par les liens existants.
- Sections, dans l'ordre : Sur Meeshy, Carnet sur Meeshy, À inviter (`MyFriendsSection`, `apps/ios/Meeshy/Features/Contacts/ContactsListViewModel.swift:231`).
- Ses lignes d'ami suivent A.
- iOS : `MyFriendsScreen`, `apps/ios/Meeshy/Features/Contacts/ContactsListTab.swift:11`. Android : `MyFriendsScreen`, `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/PeopleScreens.kt:76`. Web : `apps/web/src/routes/my-friends.tsx` (#21589).

**V3 · Cercles**

- Ouvert par le bouton Cercles de V1.
- En-tête : retour, « Cercles », et le bouton carte « Voir mes proches sur la carte » (F1).
- La phrase de tête (F1).
- La maquette dessine une recherche, « Rechercher dans mes cercles » (Q7).
- Sections, dans l'ordre : Montées à voir ; Mes liens par niveau, une ligne par niveau (F2 : Sang, Proches, Amis, Connaissances) ; Pour monter d'un cercle (F3).
- Puces : « Tout · Montées · 1 · Sang · 2 · Proches · 6 · Amis · 34 · Connaissances · 11 · Pour monter ». Une puce de niveau n'affiche que la ligne de son niveau, sous le titre « Mes liens par niveau ».
- iOS : `apps/ios/Meeshy/Features/Contacts/CirclesTab.swift` (l'introduction et la carte des positions sous « Tout » seulement, ligne 159), `apps/ios/Meeshy/Features/Contacts/CirclesViewModel.swift` (`CirclesSection`, ligne 358).
- Web : `apps/web/src/routes/discover-circles.tsx` (liste à la ligne 194, demandes à la ligne 213), `apps/web/src/routes/discover-circles-parts.tsx`.
- Android : `apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/circles/CirclesTab.kt`.
- Aucune des trois plateformes ne porte aujourd'hui de section « Pour monter » ni de champ de recherche dans cette vue.

### Vues candidates : le principe s'applique

**C1 · Notifications**

- Empile : une liste de notifications, partagée en onze catégories après « Tout » (`packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationCategory.swift:23`). Un rail de catégories existe déjà, « Tout » en premier.
- iOS : `packages/MeeshySDK/Sources/MeeshyUI/Notifications/NotificationListScreen.swift:107`, `apps/ios/Meeshy/Features/Notifications/NotificationListView.swift`.
- Web : `apps/web/src/routes/notifications.tsx:220`.
- Android : `apps/android/feature/notifications/src/main/kotlin/me/meeshy/app/notifications/NotificationCategoryChips.kt:51`.
- Verdict : `s'applique`. Les catégories sont plus de trois parties d'une même liste, et le rail a déjà la forme voulue ; deux points restent ouverts (Q8).

### Vues candidates : le principe ne s'applique pas

**C2 · Journal d'appels**

- Empile : une liste, deux puces (Tous, Manqués) et une bascule Vidéo qui se compose avec elles.
- iOS : `apps/ios/Meeshy/Features/Contacts/CallsTab.swift:63`. Web : `apps/web/src/routes/calls.tsx:225`, `apps/web/src/routes/calls-parts.tsx:144`. Android : `apps/android/feature/calls/src/main/kotlin/me/meeshy/app/calls/CallHistoryControls.kt:65`.
- Verdict : `ne s'applique pas`. Moins de trois sections, et la bascule Vidéo est un filtre qui se compose, pas une section.

**C3 · Liste des conversations**

- Empile : une liste, sous une rangée de filtres composés (un appui pose, un second retire).
- iOS : `apps/ios/Meeshy/Features/Main/Views/ConversationListView+FilterChips.swift:13`. Web : `apps/web/src/components/list-filter-chips.tsx:36`, `apps/web/src/routes/conversations.tsx:601`. Android : `apps/android/feature/conversations/src/main/kotlin/me/meeshy/app/conversations/ConversationFilterBar.kt:54`.
- Verdict : `ne s'applique pas`. Les filtres se cumulent : ce ne sont pas des sections, et la loi 4 exclut plusieurs puces actives.

**C4 · Favoris**

- Empile : une liste, filtre Tout, Publications, Réels.
- iOS : `apps/ios/Meeshy/Features/Main/Views/BookmarksView.swift:42`. Web : `apps/web/src/routes/bookmarks.tsx:189`. Android : `apps/android/feature/feed/src/main/kotlin/me/meeshy/app/feed/BookmarksScreen.kt`.
- Verdict : `ne s'applique pas`. Deux sections seulement.

**C5 · Profil**

- Empile : deux faces, Vitrine et Actions, en pages.
- iOS : `apps/ios/Meeshy/Features/Profile/Faces/ProfileFace.swift:8`, `apps/ios/Meeshy/Features/Profile/Views/ProfileView.swift:477`. Web : `apps/web/src/components/profile-tabs.tsx:66`. Android : `apps/android/feature/profile/src/main/kotlin/me/meeshy/app/profile/ProfileFaceBar.kt`.
- Verdict : `ne s'applique pas`. Ce sont des pages, pas les parties d'une liste, et il y en a deux.

**C6 · Réglages**

- Empile : des blocs de réglages et des portes vers des écrans.
- iOS : `apps/ios/Meeshy/Features/Settings/Views/SettingsView.swift`. Web : `apps/web/src/routes/settings.tsx`. Android : `apps/android/feature/settings/src/main/kotlin/me/meeshy/app/settings/SettingsScreen.kt:250`.
- Verdict : `ne s'applique pas`. Les réglages sont une navigation, pas une liste filtrable.

**C7 · Détail d'une communauté**

- Empile : deux onglets, canaux et publications (`apps/web/src/routes/community-tabs.tsx:16`).
- iOS : `apps/ios/Meeshy/Features/Community/CommunityDetailView.swift:52`. Web : `apps/web/src/routes/community-tabs.tsx:22`. Android : `apps/android/feature/community/src/main/kotlin/me/meeshy/app/community/CommunityDetailScreen.kt:608`.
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
- iOS : `apps/ios/Meeshy/Features/Main/Views/GlobalSearchView.swift:133`. Web : `apps/web/src/components/global-search-screen.tsx:231`. Android : `apps/android/feature/conversations/src/main/kotlin/me/meeshy/app/conversations/GlobalSearchChrome.kt:163`.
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

- **Q1 · Le rail pendant la recherche.** Quand les résultats remplacent les sections (loi 9), le rail reste-t-il visible, se grise-t-il, ou sort-il ? Sur `dev`, la règle du kit (loi 14) le fait sortir, sans décision écrite.
- **Q2 · La recherche de « Mes amis » et du Carnet.** Sur iOS, celle de « Mes amis » filtre la liste sur place (`apps/ios/Meeshy/Features/Contacts/ContactsListViewModel.swift:27`), elle ne remplace pas les sections. La loi 9 vaut-elle aussi pour ces listes, ou la recherche y filtre-t-elle dans la puce courante ?
- **Q3 · La puce active dont la section se vide.** Je réponds à la dernière demande sous « À répondre » : la vue revient-elle à « Tout », ou montre-t-elle un état vide ? Sur `dev`, la règle du kit revient à « Tout », sans décision écrite.
- **Q4 · Le rail quand il reste moins de trois sections non vides.** Les sections vides retirées (loi 7), le rail se pose-t-il encore avec « Tout » et une ou deux puces ? Sur `dev`, la règle du kit ne le pose pas, sans décision écrite.
- **Q5 · Les anciens liens vers une section.** Un lien qui visait une section (`apps/web/src/routes/discover.tsx:467`, `apps/ios/Meeshy/Features/Contacts/CirclesTab.swift:59`) active-t-il sa puce, ou place-t-il la liste sur la section sous « Tout » ?
- **Q6 · « Mes amis » sur le web.** La v2 répond en partie : sur le web, mes amis vivent dans la section « Amis » de la vue Amis (G1), et le web n'a pas de Carnet. Reste ouvert : l'écran « Mes amis » du web (`apps/web/src/routes/my-friends.tsx`) garde-t-il son rail ? Les filtres En ligne et Hors ligne ont quitté « Mes amis » sur iOS (`apps/ios/Meeshy/Features/Contacts/ContactsListViewModel.swift:26`) et sur Android (`apps/android/feature/contacts/src/main/kotlin/me/meeshy/app/contacts/PeopleScreens.kt:71`).
- **Q7 · Cercles : la recherche.** La maquette v2 dessine « Rechercher dans mes cercles », le cahier (F1 à F4) ne la nomme pas, et aucune plateforme ne la porte. La vue en gagne-t-elle une ? L'introduction et la carte des positions ne paraissent que sous « Tout » sur iOS (`apps/ios/Meeshy/Features/Contacts/CirclesTab.swift:159`) : est-ce la règle des trois plateformes ?
- **Q8 · Notifications (C1).** Sous « Tout », la liste reste-t-elle chronologique ou passe-t-elle section par section ? « Non lues » est un état, pas une section : reste-t-elle une puce ? Le web replie des catégories dans un menu (`apps/web/src/routes/notifications.tsx:220`) : toutes passent-elles dans le rail ?
- **Q9 · Recherche globale (C11).** Les trois onglets deviennent-ils un rail avec « Tout » ?
- **Q10 · Mes stories (C12).** Les quatre onglets deviennent-ils un rail avec « Tout », sur les trois plateformes ?
- **Q11 · Mes liens (C13).** Adresses, liens créés et liens arrêtés sont-ils les sections d'une même liste ?
- **Q12 · Médias d'une conversation (C14).** Le rail de genres gagne-t-il un « Tout » qui empile les sept genres ?
- **Q13 · La sémantique lue.** La rangée du kit sait se dire comme un choix ou comme des onglets (`packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyChipRowRule.swift:23`). Laquelle pour le rail de sections ?
- **Q14 · « Jouer » et « Du nouveau » dans la vue Amis (#22497).** La maquette v2 ne les dessine plus (V1). Quittent-elles la cible, ou reviennent-elles quand leur donnée existe (#21590) ?
- **Q15 · « Charge de la batterie » ou « Tu as la charge ? » (#22498).** Le même jour, la spec `docs/superpowers/specs/2026-12-06-ville-des-publications-et-tu-as-la-charge-design.md` (§ 2) remplace le bouton « Demander un relevé » par « Tu as la charge ? », un échange Oui / Non qu'iOS et le web portent déjà. Le cahier v2 nomme ce bouton « Charge de la batterie » (B3). Quel libellé porte l'action, au menu de l'aperçu (B2), au profil et sur la fiche de la carte ?
- **Q16 · La première puce du Carnet (#22499).** La maquette et le catalogue iOS écrivent « Tous » (`contacts.phonebook.filter.all`), la loi 2 écrit « Tout ». Lequel ?

## Pour les agents qui alignent une vue

- **Lire ce fichier avant de toucher une vue complexe.** Un écart avec une loi est un défaut à corriger, ou une décision à demander dans une issue `décision-produit`. Il ne se tranche jamais en silence.
- Le rail est `MeeshyChipRow` du kit sur les trois plateformes (loi 14). Ne pas écrire de rail local, ne pas étendre `ContactsFilterChip` ni un `FilterChip` Material.
- Le compte passe par la loi du compte du kit (loi 6), le titre de section par `MeeshySectionHeader`. Les libellés de puce sont ceux des titres de section, dans les sept langues.
- Les sections se calculent par une règle pure et testable, comme `FriendsSections.resolve` (`apps/ios/Meeshy/Features/Contacts/FriendsSections.swift:52`) : les puces en dérivent, une section vide n'en produit pas.
- La sélection appartient à l'hôte de la vue, pas à la rangée. Elle vit aussi longtemps que la vue dans la pile (loi 10).
- Une loi qui touche une plateforme touche les trois. L'ordre de travail est iOS, puis Android, puis le web sur demande.
- Une vue marquée `à trancher` ou visée par une question ouverte n'est pas alignée avant la décision.
- **La vue Amis v2 se lit par ses identifiants** (A1 à H2). Chaque règle a sa loi pure et son test (H2). Un élément sans donnée servie ne se dessine pas : ni repli inventé, ni place réservée.
- Le kit d'abord : l'avatar (`MeeshyAvatar`), la batterie (`BatteryGlyph`), l'orbite (`AvatarListeningOrbit`), la flamme (la règle de `ConversationHeaderFlame`), la fiche de la carte unifiée pour l'aperçu. Un port sur Android ou le web reprend la géométrie et les règles d'iOS, chiffre pour chiffre.
- La conformité se relève par `.claude/workflows/meeshy-conformite-vues.js` (mode d'emploi dans le `.md` voisin), avec `planche` = ce fichier.
