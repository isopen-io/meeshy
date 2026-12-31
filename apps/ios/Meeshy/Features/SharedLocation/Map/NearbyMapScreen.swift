import SwiftUI
import MeeshySDK
import MeeshyUI

/// TOUS MES PROCHES SUR LA CARTE (#18872, planche Carte-Proches). Chacun est son épingle (K36) à la précision qu'il m'a
/// donnée ; les puces (K04) ne montrent qu'un cercle ; la feuille basse range « Autour de toi » du plus près (K39, son
/// temps restant en anneau K09), puis ceux qui viennent d'arrêter, puis « Partager ma position » (K40) et qui me voit.
/// Toucher une épingle ou une rangée ouvre la carte de cette personne.
struct NearbyMapScreen: View {
    @StateObject private var model = SharedLocationsMapViewModel()
    @ObservedObject private var sharing: SharedLocationSharingCenter
    @ObservedObject private var asks: SharedLocationAskCenter
    @StateObject private var places = LocationPlaceNamer()
    @State private var isOffline = NetworkMonitor.shared.isOffline
    @State private var viewport: LocationMapViewport?
    @State private var focus: LocationMapFocus?
    @State private var filter: NearbyCircleFilter = .all
    @State private var sort: NearbySort = .nearest
    @State private var me: SharedLocationFix?
    @State private var opened: ShareMyLocationRecipient?
    @State private var sharesMine = false
    @State private var sheetHeight: CGFloat = 0
    /// « Autour de toi » se range d'un glissement vers le bas pour libérer la carte, et revient par son bouton (#19885).
    @State private var showsAround = true
    @State private var style = LocationMapStyleMemory.load()
    @State private var isLocationRefused = false
    @StateObject private var talkie = TalkieSender()
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    @Environment(\.horizontalSizeClass) private var sizeClass
    private var theme: ThemeManager { ThemeManager.shared }
    private let reach: PersonMapReach

    init(sharing: SharedLocationSharingCenter = SharedLocationSharingHolder.center(),
         asks: SharedLocationAskCenter = SharedLocationAskHolder.center(),
         reach: PersonMapReach = .live) {
        self.reach = reach
        _sharing = ObservedObject(wrappedValue: sharing)
        _asks = ObservedObject(wrappedValue: asks)
    }

    private var shown: [SharedLocationPin] {
        let placements = NearbyRules.arranged(model.pins.map { placement($0) }, filter: filter, sort: sort)
        return placements.compactMap { model.pin(for: $0.id) }
    }

    var body: some View {
        Group {
            if sizeClass == .regular {
                HStack(spacing: 0) {
                    ScrollView { sheetContent.padding(.top, MeeshySpacing.xxl) }
                        .frame(width: 380)
                    Divider()
                    mapStage
                }
            } else {
                mapStage.meeshyAnchoredSheet(
                    isPresented: $showsAround, accessibilityLabel: LocationMapCopy.nearbyTitle,
                    height: .detents([0.42, 0.85], initial: 0), isDragDismissEnabled: true,
                    closeLabel: nil, surface: .dark, outside: .passesThrough
                ) { ScrollView { sheetContent } }
            }
        }
        .task { await appear() }
        .onReceive(NetworkMonitor.shared.isOfflinePublisher.receive(on: DispatchQueue.main)) { isOffline = $0 }
        .adaptiveOnChange(of: model.pins, initial: true) { _, pins in Task { await places.resolve(pins) } }
        .fullScreenCover(item: $opened) { person in
            PersonLocationMapScreen(userId: person.userId, displayName: person.name,
                                    onWrite: leaving(reach.onWrite(userId: person.userId)),
                                    onCall: leaving(reach.onCall(userId: person.userId, displayName: person.name)))
        }
        .sheet(isPresented: $sharesMine) {
            ShareMyLocationSheet(recipients: model.pins.map {
                ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
            })
        }
    }

    // MARK: - La carte

    /// La carte s'étend sous la barre système ; les commandes, elles, restent dans la zone sûre de l'écran où l'on est
    /// (#19885) : posées sur un fond qui la respecte, jamais dans une pile que la carte agrandit jusqu'au bord.
    private var mapStage: some View {
        Color.clear
            .background {
                ZStack {
                    LocationMapCanvas(focus: focus, style: style, onViewport: { viewport = $0 },
                                      onRegionSettled: { model.regionChanged($0.bounds) })
                    LocationMapPinsLayer(viewport: viewport, pins: shown, me: me,
                                         meShare: LocationMapOwnShare.resolve(recipientIds: recipientIds, focusedUserId: nil),
                                         isOffline: isOffline, onSelect: { open($0) }, talkie: talkie)
                }
                .ignoresSafeArea()
            }
            .overlay(alignment: .top) {
                VStack(spacing: MeeshySpacing.md) {
                    header
                    filters
                    sharingCapsule
                    LocationTravelPill(me: me, places: places)
                }
                .padding(.top, MeeshySpacing.sm)
                .frame(maxWidth: .infinity)
                // Une carte est un fond CLAIR : le verre s'y fonce pour que l'encre blanche se lise (#19885).
                .meeshyGlassTone(.onLight)
            }
            .overlay(alignment: .bottom) {
                HStack(alignment: .bottom) {
                    if sizeClass != .regular, !showsAround {
                        MeeshyGlassButton(systemImage: "list.bullet", label: LocationMapCopy.showAround, size: .s44,
                                          action: { showsAround = true })
                            .accessibilityIdentifier("locationMap.nearby.showAround")
                    }
                    Spacer()
                    LocationMapControls(style: style,
                                        locate: LocationMapLocateState.make(isRefused: isLocationRefused, viewport: viewport,
                                                                            me: me.map { ($0.latitude, $0.longitude) }),
                                        onCycleStyle: { style = LocationMapStyleMemory.cycled(from: style) },
                                        onLocate: { locateMe() })
                }
                .padding(MeeshySpacing.lg)
                .padding(.bottom, sizeClass == .regular || !showsAround ? 0 : sheetHeight)
                .meeshyGlassTone(.onLight)
            }
            .onMeeshyAnchoredSheetFootprint { sheetHeight = $0?.height ?? 0 }
    }

    /// Écrire ou appeler quitte aussi « Mes proches » : la conversation ou l'appel s'ouvre sous elle.
    private func leaving(_ action: (() -> Void)?) -> (() -> Void)? {
        action.map { act in { dismiss(); act() } }
    }

    private var recipientIds: [String] { sharing.roster.pruned(now: Date()).recipients.map(\.userId) }

    /// La barre de l'écran (K28 `bar`, nue) : retour, la capsule K28 à deux lignes — « Mes proches », son étiquette
    /// « Nouveau » le temps de la première visite, combien partagent — pleine jusqu'à l'entonnoir.
    private var header: some View {
        MeeshyCollapsingHeroBar(surface: .bare) {
            MeeshyGlassButton(systemImage: "chevron.backward", label: LocationMapCopy.back, size: .s44, action: { dismiss() })
        } title: {
            ProfileNoveltyReader(feature: .closeOnesMap, accountId: AuthManager.shared.currentUser?.id) { badge in
                MeeshyCollapsingHeroCapsule(LocationMapCopy.nearbyTitle,
                                            subtitle: LocationMapCopy.nearbySubtitle(model.pins.count),
                                            titleBadge: badge, width: .fill, tone: .onLight) { EmptyView() }
            }
        } trailing: {
            arrangeMenu
        }
    }

    /// L'entonnoir : l'ordre de « Autour de toi » et le cercle montré, les mêmes que les puces.
    private var arrangeMenu: some View {
        Menu {
            Picker(LocationMapCopy.sortLabel, selection: $sort) {
                ForEach(NearbySort.allCases, id: \.self) { item in Text(LocationMapCopy.sort(item)).tag(item) }
            }
            Picker(LocationMapCopy.filtersLabel, selection: $filter) {
                ForEach(NearbyCircleFilter.allCases, id: \.self) { item in
                    Text(item.level.map { CircleLevelNames.title(of: $0) } ?? LocationMapCopy.all).tag(item)
                }
            }
        } label: {
            MeeshyGlassButtonFace(systemImage: "line.3.horizontal.decrease", kind: filter == .all && sort == .nearest ? .normal : .active)
        }
        .accessibilityLabel(LocationMapCopy.sortLabel)
        .accessibilityValue(LocationMapCopy.sortValue(sort, circles: filter.level.map { CircleLevelNames.title(of: $0) } ?? LocationMapCopy.all))
    }

    private var filters: some View {
        let counts = NearbyRules.counts(model.pins.map { placement($0) })
        return MeeshyChipRow(
            NearbyCircleFilter.allCases.map { item in
                MeeshyChip(id: item.rawValue, title: filterTitle(item, count: counts[item] ?? 0),
                           systemImage: item.level.map { PersonLocationCard.circleSymbol($0) })
            },
            selection: [filter.rawValue],
            label: LocationMapCopy.filtersLabel,
            mode: .single,
            surface: .theme,
            inset: MeeshySpacing.lg,
            onChange: { _, id in filter = NearbyCircleFilter(rawValue: id) ?? .all }
        )
    }

    private func filterTitle(_ filter: NearbyCircleFilter, count: Int) -> String {
        guard let level = filter.level else { return "\(LocationMapCopy.all) \(count)" }
        return CircleLevelNames.title(of: level)
    }

    @ViewBuilder
    private var sharingCapsule: some View {
        let recipients = sharing.roster.pruned(now: Date()).recipients.map(\.userId)
        if !recipients.isEmpty {
            let names = recipients.map { id in model.pin(for: id)?.name ?? LocationMapCopy.someone }
            MeeshyNote(LocationMapCopy.sharingWith(names, locale: locale), form: .live, kind: .ok, lead: .pulse)
                .padding(.horizontal, MeeshySpacing.lg)
        }
    }

    // MARK: - La feuille

    private var sheetContent: some View {
        TimelineView(.periodic(from: .now, by: 30)) { context in
            VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
                MeeshySectionHeader(title: LocationMapCopy.around, count: shown.count) {
                    EmptyView()
                } accessory: {
                    MeeshyBadge(.label(LocationMapCopy.sort(sort)), leading: .systemImage("arrow.up.arrow.down"),
                                surface: .outline, size: .s28)
                }
                aroundList(now: context.date)
                endedList
                MeeshyButton(LocationMapCopy.shareMyPosition, systemImage: MeeshySymbol.pin, kind: .accent,
                             width: .fill, disabledReason: model.pins.isEmpty ? LocationMapCopy.emptyTitle : nil,
                             action: { sharesMine = true })
                whoSeesMe
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.bottom, MeeshySpacing.xl)
        }
    }

    @ViewBuilder
    private func aroundList(now: Date) -> some View {
        if model.pins.isEmpty {
            MeeshyStateBlock(kind: .empty, title: LocationMapCopy.emptyTitle, message: LocationMapCopy.emptyMessage,
                             secondary: askSomeoneAction, art: .glyph, size: .compact) {
                Image(systemName: "map")
            }
        } else if shown.isEmpty {
            MeeshyNote(LocationMapCopy.emptyFilter, lead: .systemImage("line.3.horizontal.decrease"))
        } else {
            VStack(spacing: 0) {
                ForEach(shown) { pin in
                    NearbyPersonRow(pin: pin, place: places.name(for: pin), distanceMeters: distance(to: pin), now: now,
                                    showsDivider: pin.id != shown.last?.id, onOpen: { open(pin.id) })
                }
            }
        }
    }

    /// « Pas sur la carte » : les partages qui viennent de finir (« Redemander »), puis ceux qui sont en pause par
    /// leur fantôme (#19562) — une rangée K39 `ghost` sans heure, sans lieu, sans précision, et rien à relancer.
    @ViewBuilder
    private var endedList: some View {
        let ghosts = model.ghosts.filter { filter.admits($0.circle) && model.pin(for: $0.id) == nil }
        let ended = model.ended.filter { filter.admits($0.circle) && model.pin(for: $0.id) == nil && model.ghost(for: $0.id) == nil }
        if !ended.isEmpty || !ghosts.isEmpty {
            MeeshySectionHeader(title: LocationMapCopy.notOnMap, form: .overline)
            VStack(spacing: 0) {
                ForEach(ended) { person in
                    MeeshyPersonRow(
                        title: person.name,
                        subtitle: LocationMapCopy.endedAgo(person.endedAt, locale: locale),
                        outfit: .muted,
                        showsDivider: person.id != ended.last?.id || !ghosts.isEmpty,
                        avatar: {
                            LivePresence { MeeshyAvatar(name: person.name, context: .custom(44),
                                         accentColor: DynamicColorGenerator.colorForName(person.name), avatarURL: person.avatarURL,
                                         presenceState: PresenceManager.shared.knownPresenceState(for: person.id),
                                         ring: KnownPeopleCache.shared.ring(for: person.id)) }
                        },
                        trailing: { reaskButton(person) }
                    )
                }
                ForEach(ghosts) { ghost in
                    MeeshyPersonRow(
                        title: ghost.name,
                        subtitle: LocationMapCopy.ghostPaused,
                        levelImage: ghost.circle.map { PersonLocationCard.circleSymbol($0) },
                        levelLabel: ghost.circle.map { CircleLevelNames.title(of: $0) },
                        levelTint: CircleLevelPaint.of(ghost.circle)?.tint,
                        outfit: .ghost,
                        ghostGlyph: "theatermasks",
                        showsDivider: ghost.id != ghosts.last?.id,
                        avatar: { EmptyView() },
                        trailing: { EmptyView() }
                    )
                    .accessibilityIdentifier("locationMap.nearby.ghost.\(ghost.id)")
                }
            }
        }
    }

    // MARK: - Redemander (#19204, #19476)

    /// « Redemander » sur un partage qui vient de finir : « Demandé » aussitôt, et plus rien à rejouer.
    @ViewBuilder
    private func reaskButton(_ person: SharedLocationEndedPin) -> some View {
        if asks.canAsk(person.id) {
            let asked = asks.hasAsked(person.id)
            MeeshyButton(asked ? SharedLocationAskWording.asked : SharedLocationAskWording.reask, kind: .tinted, size: .s44,
                         disabledReason: asked ? SharedLocationAskWording.askedAccessibility(name: person.name) : nil,
                         action: { ask(person.id) })
                .accessibilityIdentifier("locationMap.nearby.reask.\(person.id)")
        }
    }

    /// « Demander à Léo » sous le vide (planche Etat-Vide, vue 4) : à la personne dont le partage a fini le plus
    /// récemment — la passerelle ne sert pas la demande à qui n'a jamais partagé (#19369).
    private var askSomeoneAction: MeeshyStateBlockAction? {
        guard let person = model.ended.first(where: { asks.canAsk($0.id) }) else { return nil }
        let asked = asks.hasAsked(person.id)
        return MeeshyStateBlockAction(title: asked ? SharedLocationAskWording.asked : SharedLocationAskWording.ask(name: person.name),
                                      systemImage: asked ? "checkmark" : "hand.wave") {
            guard !asked else { return }
            ask(person.id)
        }
    }

    private func ask(_ userId: String) {
        Task {
            let feedback = await asks.ask(userId, kind: .reask)
            SharedLocationAskWording.show(feedback)
        }
    }

    private var whoSeesMe: some View {
        let count = sharing.roster.pruned(now: Date()).recipients.count
        return MeeshyNote(count == 0 ? LocationMapCopy.nobodySeesMe : LocationMapCopy.seenBy(count),
                          lead: .systemImage(count == 0 ? "eye.slash" : "eye"))
            .frame(maxWidth: .infinity)
    }

    // MARK: - Données

    private func placement(_ pin: SharedLocationPin) -> NearbyPlacement {
        NearbyPlacement(id: pin.id, circle: pin.circle, distanceMeters: distance(to: pin),
                        remaining: pin.deadline.timeIntervalSinceNow)
    }

    private func distance(to pin: SharedLocationPin) -> Double? {
        guard let me else { return nil }
        return LocationMapRules.distanceMeters(fromLatitude: me.latitude, fromLongitude: me.longitude,
                                               toLatitude: pin.latitude, toLongitude: pin.longitude)
    }

    private func open(_ userId: String) {
        guard let pin = model.pin(for: userId) else { return }
        opened = ShareMyLocationRecipient(userId: pin.id, name: pin.name, circle: pin.circle, avatarURL: pin.avatarURL)
    }

    private func appear() async {
        me = LocationMapOwnPosition.lastKnown()
        await model.appeared()
        refocus(animated: false)
        for person in model.ended { await asks.prepare(person.id) }
    }

    /// « Ma position » : la carte vient sur moi, comme sur toutes les cartes (#24908).
    private func locateMe() {
        Task {
            let outcome = await LocationMapOwnPosition.locate()
            isLocationRefused = outcome.isRefused
            guard let fix = outcome.fix else { return }
            me = fix
            guard let region = LocationMapRegion.fitting([(latitude: fix.latitude, longitude: fix.longitude, radiusMeters: 0)]) else { return }
            focus = LocationMapFocus(region: region, token: (focus?.token ?? 0) + 1)
        }
    }

    private func refocus(animated: Bool) {
        let people: [LocationMapSpot] = shown.map { (latitude: $0.latitude, longitude: $0.longitude, radiusMeters: $0.radiusMeters) }
        let mine: [LocationMapSpot] = me.map { [(latitude: $0.latitude, longitude: $0.longitude, radiusMeters: 0.0)] } ?? []
        guard let region = LocationMapRegion.fitting(people + mine) else { return }
        focus = LocationMapFocus(region: region, token: (focus?.token ?? 0) + 1, animated: animated)
    }
}

/// Une personne de « Autour de toi » : son nom et son cercle, le lieu servi et sa précision, la distance, le temps qui
/// reste en anneau (K09, décompte).
struct NearbyPersonRow: View {
    let pin: SharedLocationPin
    let place: String?
    let distanceMeters: Double?
    let now: Date
    let showsDivider: Bool
    let onOpen: () -> Void

    @Environment(\.locale) private var locale

    var body: some View {
        let window = SharedLocationWindow(deadline: pin.deadline, now: now)
        let motion = LocationMotionGlyph.drawn(pin.shownMotion(now: now))
        let subtitle = [motion.map(LocationMotionGlyph.label(for:)), place, LocationMapCopy.precisionWord(pin.precision)]
            .compactMap { $0 }.joined(separator: " · ")
        MeeshyPersonRow(
            title: pin.name,
            subtitle: subtitle,
            subtitleImage: motion.flatMap(LocationMotionGlyph.symbol(for:)),
            meta: distanceMeters.map { LocationMapCopy.distance($0, locale: locale) },
            metaDetail: LocationMapCopy.remainingShort(window),
            levelImage: pin.circle.map { PersonLocationCard.circleSymbol($0) },
            levelLabel: pin.circle.map { CircleLevelNames.title(of: $0) },
            levelTint: CircleLevelPaint.of(pin.circle)?.tint,
            showsDivider: showsDivider,
            onPress: onOpen,
            avatar: { LocationMapPinAvatar(pin: pin, size: MeeshyPersonRowRecipe.avatarSize(for: .regular)) },
            trailing: {
                MeeshyProgressRing(countdown: .resolve(remaining: window.remaining, total: window.total),
                                   label: LocationMapCopy.sharedFor(window), valueText: LocationMapCopy.remaining(window),
                                   tint: .solid(LocationMapTint.color(for: pin.circle)))
            }
        )
    }
}
