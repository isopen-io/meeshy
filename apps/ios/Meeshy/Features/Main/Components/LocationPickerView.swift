import SwiftUI
import Combine
import MapKit
import CoreLocation
import MeeshySDK
import MeeshyUI
import os

struct LocationPickerView: View {
    /// Couleur PRIMAIRE de la conversation — les appelants passent
    /// `conversation.accentColor`, qui est `displayPalette.primary`.
    let accentColor: String
    /// Émet un lieu COMPLET (coordonnées + nom + adresse + catégorie POI),
    /// pas de simples coordonnées nues : c'est ce que jetait l'ancienne
    /// signature `(CLLocationCoordinate2D, String?) -> Void` aux quatre call
    /// sites, dont un littéral `{ coordinate, _ in }`.
    let onSelect: (SharedPlace) -> Void
    /// Monté EN LIGNE dans le panneau d'ajout (#22694) : sans barre de
    /// navigation, la fermeture rendue au panneau par `meeshySheetClose`.
    var inline = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.meeshySheetClose) private var hostClose
    @Environment(\.composerPanelPageIsCurrent) private var isCurrentPage
    @Environment(\.composerPanelFieldFocus) private var panelFieldFocus
    @Environment(\.composerPanelQuery) private var panelQuery
    /// Le partage EN DIRECT, servi par la conversation seule (#23886).
    @Environment(\.liveLocationShareOffer) private var liveShareOffer
    @FocusState private var searchFocused: Bool
    /// En ligne, les lieux proches se listent sous la carte une fois la première position connue.
    @State private var listedNearby = false
    /// L'auteur a choisi un résultat de recherche (`LocationPickerOffer`).
    @State private var searched = false
    // Plus de référence à `ThemeManager.shared` : tout ce que cette vue pose
    // est soit une couleur de conversation, soit une couleur sémantique qui
    // s'adapte au matériau. Une vue posée sur une carte n'a pas à lire un
    // singleton global de thème.
    @Environment(\.colorScheme) private var colorScheme
    private var isDark: Bool { colorScheme == .dark }
    @StateObject private var viewModel = LocationPickerModel()
    @ObservedObject private var preferencesStore: LocationSharingPreferencesStore
    @State private var searchText = ""
    @State private var searchTask: Task<Void, Never>?
    @State private var focus: LocationMapFocus?
    @State private var didCenterOnUser = false
    @State private var isShowingSettings = false
    /// Vrai tant que la caméra bouge — pilote le soulèvement du pin.
    @State private var isMapMoving = false
    /// Ce que la carte montre, pour la couche des personnes : seule elle l'observe, le sélecteur ne se redessine pas.
    @State private var peopleViewport = UnifiedMapViewportHolder()
    /// Mes amis sur la carte du choix, à la demande (#24950).
    @State private var showsFriends = LocationPickerPeopleLaw.showsFriendsAtOpening

    /// Couleur d'ACCENT de la conversation, dérivée du primaire par la formule
    /// officielle du SDK. `DynamicColorGenerator.colorFor(context:)` calcule
    /// `accent = shiftHue(primary, -30°)` et n'applique jamais
    /// `saturationBoost` aux hex — cette dérivation reproduit donc
    /// `conversation.displayPalette.accent` à l'identique, sans imposer un
    /// nouveau paramètre aux sept sites d'appel.
    ///
    /// STOCKÉE, pas calculée : `hueShiftedHex` construit deux `UIColor` et un
    /// `Scanner` à chaque appel, et le body en fait huit usages (pin, dégradé
    /// du CTA, badge, deux boutons flottants, icônes de résultats). En
    /// propriété calculée, chaque re-rendu déclenché par un déplacement de
    /// carte refaisait tout ce travail.
    private let secondaryAccent: String

    /// Le couple primaire/accent RENDU LISIBLE sur la carte.
    ///
    /// `colorFor(context:)` mélange trois couleurs de palette ; sur certaines
    /// combinaisons le résultat est terne (vérifié au simulateur : une
    /// conversation directe rend un bleu-gris à 30 % de saturation). Posé sur
    /// une carte claire, un glyphe de cette teinte se lit mal — et depuis que
    /// les styles satellite et hybride existent, le fond peut être n'importe
    /// quoi. `adaptedColor` plafonne la luminosité à 0,60 en clair et la
    /// plancher à 0,70 en sombre tout en gardant la teinte : l'identité de la
    /// conversation reste, le contraste devient garanti.
    private struct OnMapColors { let primary: String; let accent: String }
    private let onMapLight: OnMapColors
    private let onMapDark: OnMapColors
    private var onMap: OnMapColors { isDark ? onMapDark : onMapLight }

    init(accentColor: String, inline: Bool = false, onSelect: @escaping (SharedPlace) -> Void,
         preferencesStore: LocationSharingPreferencesStore = .shared) {
        self.inline = inline
        self.preferencesStore = preferencesStore
        let accent = DynamicColorGenerator.hueShiftedHex(accentColor, degrees: -30)
        self.accentColor = accentColor
        self.secondaryAccent = accent
        // Les deux variantes sont calculées ICI, une fois : les résoudre dans
        // `body` ferait quatre conversions UIColor à chaque déplacement de
        // carte.
        self.onMapLight = OnMapColors(
            primary: DynamicColorGenerator.adaptedColor(accentColor, for: .light),
            accent: DynamicColorGenerator.adaptedColor(accent, for: .light)
        )
        self.onMapDark = OnMapColors(
            primary: DynamicColorGenerator.adaptedColor(accentColor, for: .dark),
            accent: DynamicColorGenerator.adaptedColor(accent, for: .dark)
        )
        self.onSelect = onSelect
    }

    private var precision: LocationPrecision { preferencesStore.preferences.precision }

    var body: some View {
        chrome(layout)
            .sheet(isPresented: $isShowingSettings) {
                LocationSharingSettingsSheet(accentColor: accentColor)
            }
            .onAppear { askPermissionIfShown() }
            .modifier(ComposerPanelQueryFollowing(query: $searchText))
            .adaptiveOnChange(of: searchText) { _, text in searchTyped(text) }
            .adaptiveOnChange(of: isCurrentPage) { _, current in
                if !current { searchFocused = false }
                askPermissionIfShown()
            }
            .adaptiveOnChange(of: searchFocused) { _, focused in if inline { panelFieldFocus?(focused) } }
            .onDisappear { if inline, searchFocused { panelFieldFocus?(false) } }
            .onReceive(viewModel.userLocationUpdates) { loc in
                if inline, !listedNearby {
                    listedNearby = true
                    viewModel.listNearby(around: loc)
                }
                // The adaptive map opens on a fixed neutral region on EVERY OS
                // version now — `.userLocation(fallback: .automatic)` resolved
                // synchronously on the main thread inside `updateUIView` and
                // could re-enter itself through `onMapCameraChange`, freezing
                // the picker (see `AdaptiveMapInitialRegion` in the SDK). So
                // every version recenters explicitly on the first fix only.
                guard !didCenterOnUser else { return }
                didCenterOnUser = true
                move(to: loc, meters: 1000)
            }
    }

    private func askPermissionIfShown() {
        guard LocationPickerOffer.asksPermission(inline: inline, isCurrentPage: isCurrentPage) else { return }
        viewModel.requestPermission()
    }

    @ViewBuilder private var layout: some View {
        if inline { compactPicker } else { picker }
    }

    /// **En ligne dans le panneau** (écran P5, #22112) : la recherche, la carte compacte et son pin, le lieu à
    /// envoyer, puis les lieux proches SOUS la carte. Pendant une recherche, les résultats prennent la place de
    /// la carte : le champ et la liste restent au-dessus du clavier, que le panneau laisse monter. Le champ FLOTTE
    /// (#23181) : posé en marge haute du défilement, la carte et les lieux passent dessous, il ne défile pas.
    @ViewBuilder private var compactPicker: some View {
        if let panelQuery, viewModel.foundNothing(for: searchText) {
            ComposerPanelNothingFound(outcome: .nothing, filterName: "", tint: Color(hex: accentColor), query: panelQuery)
        } else {
            compactContent
        }
    }

    private var compactContent: some View {
        ScrollView(.vertical, showsIndicators: false) {
            VStack(spacing: MeeshySpacing.sm) {
                if viewModel.isLocationRefused {
                    locationDeniedBanner
                }
                if isTypingSearch {
                    searchResultsList(viewModel.searchResults)
                } else {
                    ZStack {
                        mapView
                        centerPin
                    }
                    .frame(height: Self.compactMapHeight)
                    .overlay(alignment: .topTrailing) { floatingControls }
                    .overlay(alignment: .topLeading) {
                        if panelQuery != nil { nearbyButton(over: .regularMaterial).padding(MeeshySpacing.sm) }
                    }
                    .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
                    .padding(.horizontal, MeeshySpacing.md)
                    liveShareRow
                    bottomCard
                    if !viewModel.nearbyPlaces.isEmpty {
                        searchResultsList(viewModel.nearbyPlaces)
                    }
                }
            }
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.sm)
        }
        .safeAreaInset(edge: .top, spacing: 0) { if panelQuery == nil { searchBar } }
        .scrollDismissesKeyboard(.interactively)
    }

    static let compactMapHeight: CGFloat = 170

    private var isTypingSearch: Bool {
        (searchFocused || !searchText.isEmpty) && !viewModel.searchResults.isEmpty
    }

    /// La carte, sa recherche et sa carte du bas : identiques en feuille et en ligne.
    private var picker: some View {
        ZStack {
            mapView

            centerPin

            VStack(spacing: 0) {
                searchBar
                if viewModel.isLocationRefused {
                    locationDeniedBanner
                }
                // DANS le flux, sous la barre — pas en calque séparé avec un
                // décalage deviné. Une constante aurait dû anticiper la
                // hauteur de la barre, qui grandit avec le Dynamic Type :
                // aux tailles d'accessibilité elle serait repassée
                // par-dessus la colonne, c'est-à-dire le bug d'origine.
                floatingControls
                Spacer()
                liveShareRow
                bottomCard
            }
        }
    }

    @ViewBuilder
    private func chrome<Content: View>(_ content: Content) -> some View {
        if inline {
            content
        } else {
            NavigationStack {
                content
                    .navigationBarTitleDisplayMode(.inline)
                    .toolbar {
                        ToolbarItem(placement: .cancellationAction) {
                            Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) { close() }
                                .foregroundStyle(Color(hex: accentColor))
                        }
                        ToolbarItem(placement: .principal) {
                            Text(String(localized: "location.title", defaultValue: "Choisir un lieu", bundle: .main))
                                .font(MeeshyFont.relative(MeeshyFont.calloutSize, weight: .bold))
                                .accessibilityAddTraits(.isHeader)
                        }
                    }
            }
        }
    }

    // MARK: - Permission

    /// Refus de localisation : le picker restait muet (l'échec CoreLocation ne
    /// produisait qu'un log) et l'utilisateur attendait un recentrage qui
    /// n'arriverait jamais. Le bandeau explique et renvoie aux Réglages ; la
    /// sélection manuelle sur la carte reste parfaitement utilisable, donc on
    /// n'obstrue rien.
    private var locationDeniedBanner: some View {
        Button {
            MediaPermissionCoordinator.openSettings()
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "location.slash.fill")
                    .font(MeeshyFont.relative(13, weight: .semibold))
                Text(MediaPermissionCoordinator.locationDeniedMessage)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .medium))
                    .multilineTextAlignment(.leading)
                Spacer(minLength: 0)
            }
            .foregroundColor(MeeshyColors.warning)
            .padding(.horizontal, MeeshySpacing.md)
            .padding(.vertical, MeeshySpacing.smPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(MeeshyColors.warning.opacity(MeeshyOpacity.light))
            )
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.sm)
    }

    // MARK: - Map

    /// LA FORME « CHOIX » DE LA CARTE COMMUNE (#24906) : la base `LocationMapCanvas` glisse SOUS un pin fixe, posé au
    /// centre par le ZStack (ancré à une coordonnée, il voyageait avec la carte puis resautait au relâchement). Le
    /// centre où la carte se pose est le lieu choisi ; la carte qui bouge soulève le pin. Le fond est celui du réglage
    /// « Type de carte ». La carte ne s'ouvre jamais sur « ma position » résolue par MapKit (la ré-entrance qui gelait
    /// le sélecteur) : elle vient sur moi au premier relevé, par un cadrage explicite.
    private var mapView: some View {
        ZStack {
            canvas
            LocationPickerPeopleLayer(holder: peopleViewport, myLatitude: viewModel.userLocation?.latitude,
                                      myLongitude: viewModel.userLocation?.longitude, showsFriends: showsFriends)
        }
        .ignoresSafeArea(edges: .bottom)
    }

    private var canvas: some View {
        LocationMapCanvas(
            focus: focus,
            style: preferencesStore.preferences.mapStyle.canvasStyle,
            hidesLabels: preferencesStore.preferences.mapStyle.hidesLabels,
            onViewport: { peopleViewport.publish($0) },
            onRegionSettled: { viewport in
                viewModel.updateSelectedLocation(
                    CLLocationCoordinate2D(latitude: viewport.centerLatitude, longitude: viewport.centerLongitude))
            },
            onMovingChange: { moving in
                // Garde d'écriture UNIQUE par geste : republier la même valeur re-rendrait la carte pour rien.
                guard isMapMoving != moving else { return }
                isMapMoving = moving
            }
        )
    }

    /// Cadre la carte sur un point, à une étendue donnée en mètres.
    private func move(to coordinate: CLLocationCoordinate2D, meters: Double) {
        let spot: LocationMapSpot = (latitude: coordinate.latitude, longitude: coordinate.longitude, radiusMeters: meters / 2)
        guard let region = LocationMapRegion.fitting([spot], margin: 1) else { return }
        focus = LocationMapFocus(region: region, token: (focus?.token ?? 0) + 1)
    }

    // MARK: - Pin central

    /// Le pin que la carte glisse dessous. Il se soulève au premier signe de
    /// mouvement et se repose quand la caméra s'arrête.
    ///
    /// Non interactif (`allowsHitTesting(false)`) : il occupe le centre de
    /// l'écran, exactement là où l'utilisateur pose le doigt pour déplacer la
    /// carte — capter ce toucher rendrait la carte impossible à bouger par son
    /// milieu.
    private var centerPin: some View {
        let lift = MapPinLift.style(lifted: isMapMoving)
        // ZStack, PAS VStack : empilés verticalement, c'est la PAIRE
        // pin + ombre qui se retrouve centrée, donc le pin lui-même flotte
        // au-dessus du centre réel de la carte — il désignerait un point
        // différent de celui que `onRegionChange` rapporte. Ici le pin est à
        // l'exact centre au repos et l'ombre est décalée sous lui.
        return ZStack {
            Ellipse()
                .fill(Color.black.opacity(lift.shadowOpacity))
                .frame(width: 14, height: 5)
                .scaleEffect(lift.shadowScale)
                .blur(radius: 1)
                .offset(y: 22)

            Image(meeshySymbol: MeeshySymbol.pin)
                // Chrome de carte à taille d'écran fixe, pas du texte à lire :
                // le mettre à l'échelle du Dynamic Type le décrocherait du
                // point qu'il marque (doctrine 74i/86i).
                .font(.system(size: 36))
                .foregroundStyle(Color(hex: onMap.primary), Color(hex: onMap.accent).opacity(MeeshyOpacity.medium))
                .shadow(color: Color(hex: onMap.accent).opacity(MeeshyOpacity.strong), radius: 6, y: 3)
                .scaleEffect(lift.scale)
                .offset(y: lift.yOffset)
        }
        .animation(.spring(response: 0.32, dampingFraction: 0.68), value: isMapMoving)
        .allowsHitTesting(false)
        .accessibilityHidden(true)
    }

    // MARK: - Contrôles flottants

    /// Colonne trailing posée SOUS la barre de recherche, dans le flux du
    /// `VStack` — donc toujours dégagée, quelle que soit la hauteur qu'atteint
    /// la barre. Elle s'efface quand des résultats s'affichent : la liste a
    /// alors la priorité visuelle, et c'est le seul recouvrement accepté.
    private var floatingControls: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            controlButton(
                icon: "info.circle",
                label: String(localized: "location.settings.open", defaultValue: "Réglages de partage de position", bundle: .main)
            ) {
                isShowingSettings = true
            }

            controlButton(icon: LocationPickerPeopleLaw.symbol(showsFriends: showsFriends),
                          label: LocationPickerPeopleCopy.friends(shown: showsFriends)) {
                showsFriends.toggle()
            }

            LocationMapControls(locate: LocationMapLocateState.make(isRefused: viewModel.isLocationRefused,
                                                                    viewport: nil, me: nil)) {
                viewModel.centerOnUser()
                if let loc = viewModel.userLocation {
                    move(to: loc, meters: 500)
                }
            }
        }
        .padding(.trailing, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.md)
        // Cadre pleine largeur pour ancrer la colonne à droite. La zone vide à
        // gauche ne capte rien (aucun fond, aucun `contentShape`), la carte
        // reste donc déplaçable dessous — même patron que la barre de recherche
        // juste au-dessus.
        .frame(maxWidth: .infinity, alignment: .trailing)
        .opacity(viewModel.searchResults.isEmpty ? 1 : 0)
        .allowsHitTesting(viewModel.searchResults.isEmpty)
        .animation(.easeInOut(duration: 0.18), value: viewModel.searchResults.isEmpty)
    }

    private func controlButton(
        icon: String,
        label: String,
        action: @escaping () -> Void
    ) -> some View {
        Button {
            action()
        } label: {
            Image(systemName: icon)
                // Chrome de carte ancré à une taille d'écran fixe, pas du texte
                // à lire : le mettre à l'échelle du Dynamic Type le décrocherait
                // de la grille de contrôles (doctrine 86i).
                .font(.system(size: 16, weight: .semibold))
                .foregroundStyle(Color(hex: onMap.accent))
                .frame(width: 40, height: 40)
                .adaptiveGlass(in: Circle())
                .clipShape(Circle())
                .shadow(color: .black.opacity(MeeshyOpacity.light), radius: 6, y: 2)
                // Cible tactile Apple HIG (44 pt) sans grossir le disque
                // visible (40 pt). L'ORDRE compte : `frame` d'abord, puis
                // `contentShape` — l'inverse découperait la zone tactile sur
                // le disque de 40 et la cible resterait sous-dimensionnée.
                .meeshyTapTarget()
                .contentShape(Circle())
        }
        .accessibilityLabel(label)
    }

    // MARK: - Search Bar

    /// La recherche suit la frappe, 300 ms après la dernière touche : assez pour ne pas lancer une requête par lettre,
    /// assez peu pour que la liste réponde avant qu'on cherche « Entrée ». Un résultat choisi écrit son nom dans le
    /// champ : ce n'est pas une nouvelle requête, la liste ne doit pas se rouvrir.
    private func searchTyped(_ text: String) {
        searchTask?.cancel()
        guard !text.isEmpty else { return viewModel.search(query: "") }
        guard text != viewModel.selectedName else { return }
        searchTask = Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(300)), !Task.isCancelled else { return }
            viewModel.search(query: text)
        }
    }

    /// « Autour de moi » : dans le champ, ou posé sur la carte quand le panneau tient le champ.
    private func nearbyButton(over fill: some ShapeStyle) -> some View {
        Button {
            if inline { viewModel.listNearby() } else { viewModel.searchNearby() }
        } label: {
            Label(String(localized: "location.nearby", defaultValue: "Autour de moi", bundle: .main),
                  systemImage: "location.circle.fill")
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .labelStyle(.titleAndIcon)
                .lineLimit(1)
                .foregroundColor(Color(hex: accentColor))
                .padding(.horizontal, MeeshySpacing.smPlus)
                .frame(minHeight: 30)
                .background(fill, in: Capsule())
        }
        .accessibilityHint(String(localized: "location.nearby.hint", defaultValue: "Liste les lieux nommés autour de toi", bundle: .main))
    }

    private var searchBar: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "magnifyingglass")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .medium))
                .foregroundStyle(Color(hex: accentColor))
                .accessibilityHidden(true)

            TextField(String(localized: "location.search-placeholder", defaultValue: "Rechercher un lieu…", bundle: .main), text: $searchText)
                .font(MeeshyFont.relative(MeeshyFont.labelSize))
                .textFieldStyle(.plain)
                .autocorrectionDisabled()
                .focused($searchFocused)
                .onSubmit { viewModel.search(query: searchText) }

            if searchText.isEmpty {
                nearbyButton(over: Color(hex: accentColor).opacity(MeeshyOpacity.light))
            } else {
                Button {
                    searchText = ""
                    viewModel.searchResults.removeAll()
                } label: {
                    Image(systemName: "xmark.circle.fill")
                        .font(MeeshyFont.relative(MeeshyIconSize.sm))
                        .foregroundStyle(Color.secondary)
                }
                .accessibilityLabel(String(localized: "common.clear-search", defaultValue: "Effacer la recherche", bundle: .main))
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.smPlus)
        // iOS 26 Liquid Glass — floating search bar over the map. The SDK
        // Compatibility wrapper owns the gating + the .ultraThinMaterial fallback.
        // Neutral (no tint): a search bar reads as OS chrome, not conversation content.
        .adaptiveGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .shadow(color: .black.opacity(MeeshyOpacity.subtle), radius: 8, y: 2)
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
        .overlay(alignment: .top) {
            if !inline, !viewModel.searchResults.isEmpty {
                searchResultsList(viewModel.searchResults)
                    .padding(.top, 52)
            }
        }
    }

    // MARK: - Search Results

    private func searchResultsList(_ items: [MKMapItem]) -> some View {
        VStack(spacing: 0) {
            ForEach(items, id: \.self) { item in
                Button {
                    let coord = item.placemark.coordinate
                    viewModel.updateSelectedLocation(coord)
                    searched = true
                    // Après `updateSelectedLocation` (qui les remet à `nil`) :
                    // MapKit connaît déjà le nom et la catégorie POI du
                    // résultat choisi, inutile d'attendre le géocodage inverse.
                    viewModel.selectedName = item.name
                    // `pointOfInterestCategory` vit sur `MKMapItem` lui-même
                    // depuis iOS 13 — PAS sur `MKPlacemark`/`CLPlacemark`, qui
                    // ne l'expose pas.
                    viewModel.selectedCategory = item.pointOfInterestCategory?.rawValue
                    viewModel.reverseGeocode(coord)
                    move(to: coord, meters: 500)
                    searchText = item.name ?? ""
                    searchFocused = false
                    if let panelQuery {
                        panelQuery.write(searchText)
                        UIApplication.shared.sendAction(#selector(UIResponder.resignFirstResponder), to: nil, from: nil, for: nil)
                    }
                    viewModel.searchResults.removeAll()
                } label: {
                    HStack(spacing: MeeshySpacing.smPlus) {
                        // Glyph constrained in a fixed 28×28 badge — a scalable
                        // font would overflow the frame. Kept fixed + hidden from
                        // VoiceOver (the result name carries the meaning; doctrine 86i).
                        Image(meeshySymbol: MeeshySymbol.pin)
                            // Fixed: glyph centered in a fixed 28×28 circle badge;
                            // a scalable font would overflow the frame (doctrine 86i).
                            // Decorative — the place name carries the meaning.
                            .font(.system(size: 12, weight: .semibold))
                            // Accent ADAPTÉ et couleurs sémantiques : cette
                            // liste flotte sur le même verre que la carte du
                            // bas, au-dessus d'un fond de carte devenu
                            // imprévisible avec les styles satellite et
                            // hybride. Les tokens de thème y disparaissaient.
                            .foregroundStyle(Color(hex: onMap.accent))
                            .frame(width: 28, height: 28)
                            .background(Circle().fill(Color(hex: onMap.accent).opacity(0.14)))
                            .accessibilityHidden(true)

                        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                            Text(item.name ?? String(localized: "location.unknown", defaultValue: "Lieu inconnu", bundle: .main))
                                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                                .foregroundStyle(Color.primary)
                                .lineLimit(1)

                            if let subtitle = item.placemark.title {
                                Text(subtitle)
                                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                                    .foregroundStyle(Color.secondary)
                                    .lineLimit(1)
                            }
                        }
                        Spacer()
                    }
                    .padding(.horizontal, MeeshySpacing.md)
                    .padding(.vertical, MeeshySpacing.sm)
                }
                if item != items.last {
                    Divider().padding(.leading, 50)
                }
            }
        }
        // Neutral Liquid Glass: a search-results dropdown floating over the map
        // is suggestion chrome, not content — kept neutral for the same reason
        // as the @mention autocomplete bar (no accent tint on chrome surfaces).
        .adaptiveGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.smPlus))
        .shadow(color: .black.opacity(MeeshyOpacity.light), radius: 10, y: 4)
        .padding(.horizontal, MeeshySpacing.lg)
    }

    // MARK: - Partage en direct

    /// Absente sans offre (post, commentaire, story, conversation chiffrée) et quand la position est refusée : le
    /// bandeau du refus dit déjà où l'autoriser.
    @ViewBuilder private var liveShareRow: some View {
        if let offer = liveShareOffer, !viewModel.isLocationRefused {
            LiveLocationShareOfferRow(accentColor: accentColor) { minutes in
                offer.start(minutes)
                close()
            }
        }
    }

    // MARK: - Bottom Card

    private var bottomCard: some View {
        LocationPickerBottomCard(
            accentColor: accentColor,
            secondaryAccent: secondaryAccent,
            onMapAccent: onMap.accent,
            title: displayedTitle,
            isGeocoding: viewModel.isGeocoding,
            place: displayedPlace,
            precision: precision,
            onConfirm: { place in
                onSelect(place)
                HapticFeedback.success()
                close()
            }
        )
    }

    /// Ce qui PARTIRA, précision appliquée. La carte du bas montre exactement
    /// ce que le destinataire recevra — pas une valeur brute qui serait
    /// dégradée en silence au moment du tap.
    private var displayedPlace: SharedPlace? {
        LocationPickerOffer.place(viewModel.sharedPlace(at: precision),
                                  refused: viewModel.isLocationRefused, searched: searched)
    }

    private func close() {
        MeeshySheetClose.perform(host: hostClose, system: { dismiss() })
    }

    /// Nom ET adresse, dédupliqués. Ne montrer que l'adresse perdrait le nom du
    /// quartier aux niveaux grossiers (« Gros-Caillou » disparaîtrait derrière
    /// « Paris, France ») ; ne montrer que le nom perdrait l'adresse complète
    /// au niveau exact.
    private var displayedTitle: String? {
        guard let place = displayedPlace else { return nil }
        return LocationSharingLabels.placeTitle(name: place.name, address: place.address)
    }
}
