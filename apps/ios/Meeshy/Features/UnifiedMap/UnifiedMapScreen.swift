import CoreLocation
import SwiftUI
import MeeshySDK
import MeeshyUI

/// LA CARTE UNIFIÉE (#21326, planche `docs/product/carte-unifiee-vue-finale.html`) : UNE carte, deux couches toujours
/// visibles — la densité des publications par type dessous, mes amis localisés dessus. Aucun interrupteur : ce qu'on
/// touche choisit le focus. Cet écran ne fait que posséder le modèle ; `UnifiedMapStageView` assemble.
struct UnifiedMapScreen: View {
    let opening: UnifiedMapOpening
    /// Présentée en plein écran (`true`) ou poussée dans la pile (`false`) : la sortie et « quitter pour écrire » en
    /// dépendent.
    let isPresented: Bool
    let entryReach: UnifiedMapEntryReach?
    /// Le contour de story de chaque personne, là où l'hôte le sert.
    let storyState: (String) -> StoryRingState

    @StateObject private var model: UnifiedMapViewModel
    /// L'outil staff « Découvrir » ouvert à la place de la carte (#24112) : l'écran le porte lui-même, donc le Feed,
    /// Chats et la fiche d'une personne ouvrent la même carte.
    @State private var showsStaffTool = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.routerCommands) private var router

    init(opening: UnifiedMapOpening, isPresented: Bool, entryReach: UnifiedMapEntryReach? = nil,
         storyState: @escaping (String) -> StoryRingState = { _ in .none }) {
        self.opening = opening
        self.isPresented = isPresented
        self.entryReach = entryReach
        self.storyState = storyState
        _model = StateObject(wrappedValue: UnifiedMapViewModel(entry: opening.entry))
    }

    var body: some View {
        if showsStaffTool {
            NearbyDiscoveryView(initialCoordinate: discoveryCenter, onBack: { showsStaffTool = false },
                                onOpenPost: openPost)
        } else {
            UnifiedMapStageView(opening: opening, isPresented: isPresented, entryReach: entryReach,
                                onStaffTool: staffTool, storyState: storyState, model: model, people: model.people,
                                sharing: SharedLocationSharingHolder.center(), asks: SharedLocationAskHolder.center())
        }
    }

    private var staffTool: (() -> Void)? {
        guard UnifiedMapStaffTool.isOffered(role: AuthManager.shared.currentUser?.role) else { return nil }
        return { showsStaffTool = true }
    }

    private var discoveryCenter: CLLocationCoordinate2D? {
        opening.center.map { CLLocationCoordinate2D(latitude: $0.latitude, longitude: $0.longitude) }
    }

    /// Sur une carte présentée, la publication s'ouvre sous la carte : la carte part d'abord.
    private func openPost(_ post: FeedPost) {
        let open = { router.openPostDetail(post, from: .nearby) }
        (UnifiedMapLeaving.wrap(open, isPresented: isPresented, leave: { dismiss() }) ?? open)()
    }
}

/// Ce dont la caméra dépend : ma position, les personnes localisées, et si leur relevé a abouti.
private struct UnifiedMapCameraInputs: Equatable {
    let me: UnifiedMapPoint?
    let people: [UnifiedMapPoint]
    let peopleAreSettled: Bool
}

/// L'ASSEMBLAGE : un seul `MKMapView` (`UnifiedMapCanvas`), les épingles des personnes au-dessus, puis les puces de
/// type, la capsule « qui me voit », les bannières d'état, le rail (ou la colonne libellée sur grand écran), les trois
/// boutons flottants, et en bas ce que le moment appelle : ma fiche, la rangée de fiches ou la liste des zones.
/// Aucun état vide (#21420) : sans personne localisée, ni rail ni fiche — la carte, sa densité et ses publications.
struct UnifiedMapStageView: View {
    let opening: UnifiedMapOpening
    let isPresented: Bool
    let entryReach: UnifiedMapEntryReach?
    let onStaffTool: (() -> Void)?
    let storyState: (String) -> StoryRingState
    @ObservedObject var model: UnifiedMapViewModel
    @ObservedObject var people: SharedLocationsMapViewModel
    @ObservedObject var sharing: SharedLocationSharingCenter
    @ObservedObject var asks: SharedLocationAskCenter

    @StateObject private var signals = UnifiedMapPeopleSignals.live()
    @StateObject private var places = LocationPlaceNamer()
    @StateObject private var actions = UnifiedMapScreenActions()
    @State private var viewport = UnifiedMapViewportHolder()
    /// Le geste sur la carte et le titre de lieu : seuls leurs lecteurs les observent, l'écran ne se redessine pas.
    @State private var motion = UnifiedMapMotionHolder()
    @State private var placeTitler = UnifiedMapPlaceTitler()
    @State private var camera = UnifiedMapCamera()
    @StateObject private var battery = UnifiedMapSelfBatteryMonitor()
    /// Un seul talkie pour la carte : l'épingle maintenue et la fiche (#21408).
    @StateObject private var talkie = TalkieSender()
    /// Le fantôme de ma position (#24113) : le même que celui de mon profil, réglé depuis ma fiche.
    @StateObject private var ghost = LocationGhostModel()
    @State private var selfPanel = UnifiedMapSelfPanel.atOpening
    @State private var viewerPeople: [String: CirclePerson] = [:]
    /// Les dernières positions connues de mes amis (#24949), et l'annuaire qui les nomme.
    @ObservedObject private var knownLive: SharedLocationsLive = SharedLocationsLiveHolder.live()
    @State private var knownDirectory: [String: CirclePerson] = [:]
    @State private var circleLinks: [RelationLink] = []
    @Environment(\.dismiss) private var dismiss
    @Environment(\.avatarCircleLevels) private var circleLevels
    @Environment(\.routerCommands) private var router
    @Environment(\.openURL) private var openURL
    @Environment(\.locale) private var locale
    /// Le contour de story de chacun, tel que le rail de stories le sait (#21406).
    @Environment(\.meeshyStoryRingResolver) private var storyTray
    @Environment(\.meeshyStoryViewerPresent) private var presentStory
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// La hauteur de la carte et celle qu'occupe ma fiche ouverte : la réserve du bas se mesure (#22231).
    @State private var mapHeight: Double = 0
    @State private var selfCardHeight: Double = 0
    /// La page d'un ami connu, arrêtée au centre de la rangée (#25070).
    @State private var rowKnownId: String?
    /// Où s'ouvre une zone : en feuille, ou en panneau à droite quand la carte garde sa place (#22663).
    @State private var zonePlacement = UnifiedMapZonePlacement.sheet

    static let zoneListMaximumHeight: CGFloat = 280
    static let railVisibleEntries = 6

    var body: some View {
        GeometryReader { proxy in
            let layout = UnifiedMapLayout.make(width: Double(proxy.size.width))
            HStack(spacing: 0) {
                if layout == .column, mounted.showsRail {
                    UnifiedMapPeopleColumn(
                        rows: UnifiedMapColumnRow.rows(rail: model.rail, pins: people.pins, me: model.myPosition,
                                                       selected: model.selectedPersonId),
                        faces: faces, onPerson: { choose($0, by: .rail) })
                        .frame(width: CGFloat(UnifiedMapLayout.columnWidth))
                        .background(.regularMaterial)
                    Divider()
                }
                stage(layout)
                if zonePlacement == .panel, model.zone != nil {
                    Divider()
                    zoneContent
                        .frame(width: CGFloat(UnifiedMapLayout.zonePanelWidth))
                        .background(.regularMaterial)
                        .transition(.move(edge: .trailing))
                }
            }
            .adaptiveOnChange(of: Double(proxy.size.height), initial: true) { _, height in mapHeight = height }
            .adaptiveOnChange(of: Double(proxy.size.width), initial: true) { _, width in
                zonePlacement = UnifiedMapLayout.zonePlacement(width: width)
            }
        }
        .background { keyCommands }
        .task { await appear() }
        .onDisappear { battery.stop() }
        .task(id: recipientIds) { await loadSharingPeople() }
        .task(id: model.zone) { await nameZone() }
        .task(id: knownLive.shownKnown.map(\.userId)) { await nameKnownPeople() }
        .adaptiveOnChange(of: model.peopleFocus, initial: true) { _, flight in
            camera.personChosen(flight, reduceMotion: reducesMotion)
        }
        .adaptiveOnChange(of: cameraInputs, initial: true) { _, inputs in settle(inputs) }
        .sheet(isPresented: zoneIsOpen) { zoneContent.presentationDetents([.medium, .large]) }
        .sheet(item: $actions.sheet) { sheet in presented(sheet) }
    }

    // MARK: - La carte et ce qui se pose dessus

    private func stage(_ layout: UnifiedMapLayout) -> some View {
        Color.clear
            .background { map.ignoresSafeArea() }
            .overlay(alignment: .top) {
                UnifiedMapMotionReader(motion: motion) { isMoving in
                    topChrome(isMoving: isMoving).meeshyGlassTone(.theme)
                }
            }
            .overlay(alignment: .leading) {
                if layout == .compact, mounted.showsRail {
                    UnifiedMapMotionReader(motion: motion) { isMoving in
                        railSide.modifier(UnifiedMapChromePresenceModifier(presence: presence(.rail, isMoving: isMoving)))
                    }
                }
            }
            .overlay(alignment: .trailing) {
                UnifiedMapMotionReader(motion: motion) { isMoving in
                    buttons(isMoving: isMoving).meeshyGlassTone(.theme)
                }
            }
            .overlay(alignment: .bottom) { bottom }
            .meeshyGlassClear(UnifiedMapGlass.isClear(over: model.style))
    }

    /// Ce que la carte sert à l'instant, et ce que la loi du chrome en déduit pour chaque pièce.
    private var situation: UnifiedMapSituation {
        UnifiedMapSituation.resolve(showsCards: mounted.showsCards, showsSelfCard: mounted.showsSelfCard,
                                    zoneIsOpen: model.zone != nil)
    }

    private func presence(_ part: UnifiedMapChromePart, isMoving: Bool) -> UnifiedMapChromePresence {
        UnifiedMapChrome.presence(of: part, in: situation, isMoving: isMoving)
    }

    private var map: some View {
        ZStack {
            UnifiedMapCanvas(patches: model.densityPatches, cellSize: model.cellSize,
                             densityOpacity: mounted.densityOpacity, pins: model.publicationPins,
                             zonePins: model.zonePins,
                             style: model.style, focus: camera.focus, onViewport: { viewport.publish($0) },
                             onFrameSettled: { frameSettled($0) }, onTouch: { touched($0) },
                             onMotion: { motion.publish($0) })
            UnifiedMapKnownPins(holder: viewport, live: SharedLocationsLiveHolder.live(),
                                people: UnifiedMapConfiguredPeople.live, opacity: mounted.peopleOpacity)
            if let place = opening.sharedPlace {
                UnifiedMapSharedPlacePin(holder: viewport, place: place, onOpen: { actions.sheet = .place })
            }
            UnifiedMapPeoplePins(
                holder: viewport, pins: people.pins, selectedId: model.selectedPersonId, me: myFix,
                meShare: LocationMapOwnShare.resolve(recipientIds: recipientIds, focusedUserId: model.selectedPersonId),
                meFace: myFace, meId: myId, meIsSelected: mounted.showsSelfCard, meBattery: battery.battery,
                isOffline: model.isOffline, friendsOpacity: mounted.peopleOpacity, talkie: talkie,
                dress: LocationMapPinDress(storyState: storyRing, ring: UnifiedMapPersonFace.servedRing(of: people.pins)),
                trace: mounted.showsCards ? UnifiedMapPersonTrace.make(pin: selectedPin, me: model.myPosition) : nil,
                traceTint: LocationMapTint.color(for: selectedPin?.circle),
                onSelect: { choose($0, by: .person) }, onSelectMe: { openSelf() }, onGroup: { group($0) })
        }
    }

    /// La tête de la carte : la sortie, le titre de lieu imprimé au centre, « qui me voit » ; dessous, les puces de
    /// type et les bannières. Le titre ne se pose dans aucun bloc et ne déplace rien.
    private func topChrome(isMoving: Bool) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                MeeshyGlassButton(systemImage: isPresented ? "chevron.down" : "chevron.backward",
                                  label: isPresented ? LocationMapCopy.close : LocationMapCopy.back,
                                  size: UnifiedMapSizing.chromeButton, action: { dismiss() })
                    .accessibilityIdentifier("unifiedMap.close")
                Spacer(minLength: 0)
                if let count = UnifiedMapViewers.count(recipients: recipientIds.count, isGhost: ghost.isGhost) {
                    UnifiedMapViewersCapsule(count: count, onOpen: { openSharing(.viewers) })
                        .modifier(UnifiedMapChromePresenceModifier(presence: presence(.viewersCapsule, isMoving: isMoving)))
                }
            }
            .frame(minHeight: UnifiedMapSizing.target)
            .overlay {
                UnifiedMapPlaceTitleHost(titler: placeTitler, isOverImagery: model.style == .satellite)
                    .padding(.horizontal, Self.placeTitleInset)
            }
            UnifiedMapKindChips(enabled: model.enabledKinds, onToggle: { model.toggle($0) })
                .modifier(UnifiedMapChromePresenceModifier(presence: presence(.kindChips, isMoving: isMoving)))
            UnifiedMapNoticeStack(banners: notices.banners, onRetry: { layer in Task { await model.retry(layer) } })
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    /// La place que le titre laisse, de chaque côté, à la sortie et à « qui me voit ».
    static let placeTitleInset: CGFloat = 64

    /// Le cadre s'est posé : la densité et les publications se rechargent, le titre de lieu se renomme.
    private func frameSettled(_ frame: UnifiedMapFrame) {
        model.frameChanged(frame)
        placeTitler.moved(frame)
    }

    /// Ma pastille est choisie quand ma fiche est ouverte (#24115).
    private var railEntries: [UnifiedMapRailEntry] {
        let selected = model.selectedPersonId ?? openKnownId ?? rowKnownId
            ?? (mounted.showsSelfCard ? UnifiedMapRailModel.meId : nil)
        return UnifiedMapRailModel.entries(rail: model.rail, known: UnifiedMapRailModel.knownOrder(knownLive.shownKnown),
                                           ended: people.ended.map(\.id), selected: selected)
    }

    private var railSide: some View {
        let entries = railEntries
        return UnifiedMapPeopleRail(isExpanded: model.focus.expandsRail, entries: entries, faces: faces, me: myFace,
                                    myBattery: battery.battery,
                                    onMe: { openSelf() }, onPerson: { choose($0, by: .rail) },
                                    onKnown: { chooseKnown($0) },
                                    onEnded: { actions.ask($0, kind: .reask) }, onExpand: { model.touched(.rail) })
            .frame(height: model.focus.expandsRail ? Self.railHeight(entries: entries.count) : nil)
            .padding(.leading, MeeshySpacing.sm)
    }

    private func buttons(isMoving: Bool) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            UnifiedMapViewportReader(holder: viewport) { shown in
                UnifiedMapFloatingButtons(mode: model.publicationMode, style: model.style,
                                          locate: LocationMapLocateState.make(
                                              isRefused: model.isLocationRefused, viewport: shown,
                                              me: model.myPosition.map { ($0.latitude, $0.longitude) }),
                                          onCycleMode: { cyclePublicationMode() },
                                          onCycleStyle: { model.cycleStyle() }, onLocate: { locate() },
                                          modePresence: presence(.modeButton, isMoving: isMoving),
                                          stylePresence: presence(.styleButton, isMoving: isMoving),
                                          locatePresence: presence(.locateButton, isMoving: isMoving))
            }
            if let onStaffTool {
                MeeshyGlassButton(systemImage: "binoculars.fill", label: UnifiedMapScreenCopy.staffDiscover,
                                  size: UnifiedMapSizing.chromeButton, action: onStaffTool)
                    .accessibilityIdentifier("unifiedMap.button.staff")
                    .modifier(UnifiedMapChromePresenceModifier(presence: presence(.staffButton, isMoving: isMoving)))
            }
        }
        .padding(.trailing, MeeshySpacing.lg)
    }

    // MARK: - Le bas : la rangée (ma fiche, puis les personnes), la liste des zones, ou ma poignée

    @ViewBuilder
    private var bottom: some View {
        if mounted.showsZoneList {
            zoneList
        } else if mounted.showsCardRow {
            cardRow
        } else if mounted.showsSelfHandle {
            UnifiedMapMotionReader(motion: motion) { isMoving in
                UnifiedMapSelfHandle(userId: myId ?? "", face: selfFace, status: selfHandleStatus,
                                     onOpen: { openSelf() })
                    .padding(MeeshySpacing.lg)
                    .modifier(UnifiedMapChromePresenceModifier(presence: presence(.selfHandle, isMoving: isMoving)))
            }
        }
    }

    /// UNE rangée pour ma fiche et celles des personnes (#24116) : ma fiche en tête, balayer au-delà du premier ami
    /// l'ouvre ; s'arrêter sur une personne la choisit, et la carte vient sur elle en ressort. Sa hauteur, mesurée,
    /// est la réserve du cadrage (#22231).
    private var cardRow: some View {
        UnifiedMapPersonCardRow(
            cards: railCards, known: knownPageIds, faces: faces, selectedId: centeredPage,
            onSettle: { settle in settled(settle) },
            onDismiss: { foldCardRow() },
            onMounted: { follow($0) }, handlers: { actions.handlers(for: $0) }, talkie: talkie,
            myCard: { selfCard }, knownCard: { knownCard($0, isPage: true) })
            .padding(.bottom, UnifiedMapSizing.cardPadding)
            .background {
                GeometryReader { row in
                    Color.clear.adaptiveOnChange(of: Double(row.size.height), initial: true) { _, height in
                        selfCardHeight = height
                    }
                }
            }
    }

    /// La page au centre : la personne choisie, sinon l'ami connu arrêté au centre, sinon ma fiche.
    private var centeredPage: String {
        UnifiedMapCardPages.centered(selected: mounted.showsCards ? model.selectedPersonId : rowKnownId,
                                     in: UnifiedMapCardPages.ids(people: railCards.map(\.id), known: knownPageIds))
    }

    private func settled(_ settle: UnifiedMapCardSettle) {
        switch settle {
        case .me: openSelf(springs: true)
        case .person(let personId):
            rowKnownId = nil
            model.swiped(to: personId)
        case .known(let userId): showKnownPage(userId)
        }
    }

    /// Tirer la rangée vers le bas rend la carte : plus personne de choisi, ma fiche repliée en sa poignée.
    private func foldCardRow() {
        model.deselect()
        rowKnownId = nil
        selfPanel = .folded
    }

    /// Ma fiche, première page de la rangée : qui me voit (mes Sangs compris) et ce que je montre, ma batterie, et
    /// sous le pouce partager, le fantôme, une conversation, une story ; sans ma position, de quoi l'activer (#22199,
    /// #24113).
    private var selfCard: some View {
        LivePresence {
            UnifiedMapSelfCard(
                model: selfModel, access: model.selfAccess, userId: myId ?? "", face: selfFace,
                battery: battery.battery, isGhostBusy: ghost.isBusy, handlers: selfHandlers)
        }
    }

    private var selfHandlers: UnifiedMapSelfHandlers {
        UnifiedMapSelfHandlers(
            onManage: { openSharing(.manage) },
            onStopAll: { stopSharingWithEveryone() },
            onSettings: { actions.sheet = .settings },
            onFold: { foldCardRow() },
            onEnableLocation: { enableLocation() },
            onGhost: { toggleGhost() },
            onNewConversation: actions.leaving({ NotificationCenter.default.post(name: .meeshyOpenNewConversation, object: nil) }),
            onNewStory: actions.leaving({ NotificationCenter.default.post(name: .openStoryComposer, object: nil) }))
    }

    private var zoneList: some View {
        ScrollView {
            UnifiedMapZoneList(
                zones: model.zones,
                publications: UnifiedMapZonePublication.rows(
                    model.listPublications, me: model.myPosition,
                    preferredLanguages: AuthManagerLanguageProvider().preferredLanguages),
                enabled: model.enabledKinds, me: model.myPosition,
                onOpen: { model.openZone($0) }, onOpenPublication: { openPublication($0) })
                .padding(MeeshySpacing.lg)
        }
        .frame(maxHeight: Self.zoneListMaximumHeight)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme)
        .padding(MeeshySpacing.lg)
    }

    // MARK: - Les feuilles

    private var zoneIsOpen: Binding<Bool> {
        Binding(get: { model.zone != nil && zonePlacement == .sheet }, set: { isOpen in
            guard !isOpen, zonePlacement == .sheet else { return }
            model.closedZone()
        })
    }

    /// La zone ouverte, la même en feuille et en panneau.
    @ViewBuilder
    private var zoneContent: some View {
        if let zone = model.zone {
            UnifiedMapZoneSheet(
                place: UnifiedMapZoneSheetModel.namingPrecision(zone.cellSize).flatMap { places.name(at: zone.center, precision: $0) },
                headline: UnifiedMapZoneSheetModel.headline(zone.cell, enabled: model.enabledKinds),
                publications: UnifiedMapZonePublication.rows(
                    model.zonePublications, me: model.myPosition,
                    preferredLanguages: AuthManagerLanguageProvider().preferredLanguages),
                isLoadingPublications: model.zoneState == .idle || model.zoneState == .loading,
                faces: faces,
                peopleByTab: Dictionary(uniqueKeysWithValues: UnifiedMapZoneTab.allCases.map { tab in
                    (tab, UnifiedMapZoneSheetModel.rows(tab: tab, people: people.pins, zone: zone.center,
                                                        me: model.myPosition))
                }),
                onOpenPublication: { id in
                    model.closedZone()
                    openPublication(id)
                },
                onPickPerson: { id in
                    model.closedZone()
                    choose(id, by: .person)
                },
                onClose: { model.closedZone() })
        }
    }

    @ViewBuilder
    private func presented(_ sheet: UnifiedMapScreenSheet) -> some View {
        switch sheet {
        case .shareMine(let recipients, let door):
            ShareMyLocationSheet(recipients: recipients, isGhost: ghost.isGhost, opening: door?.tab,
                                 searchesPlatform: door?.searchesPlatform ?? false)
        case .history(let userId, let name):
            BloodLocationScreen(userId: userId, displayName: name)
        case .settings:
            UnifiedMapLocationSettingsSheet()
        case .known(let userId):
            knownCard(userId)
        case .place:
            if let place = opening.sharedPlace { UnifiedMapSharedPlaceCard(place: place) }
        }
    }

    // MARK: - Les amis dont je connais la dernière position (#24949)

    private var knownPins: [LocationKnownPin] {
        LocationKnownPin.make(knownLive.shownKnown, people: knownDirectory)
    }

    private var openKnownId: String? {
        guard case .known(let userId) = actions.sheet else { return nil }
        return userId
    }

    private func nameKnownPeople() async {
        let ids = knownLive.shownKnown.map(\.userId)
        guard !ids.isEmpty else { return }
        knownDirectory = await UnifiedMapConfiguredPeople.live.people(for: ids)
    }

    /// Toucher un ami du rail dont je connais la dernière position : la carte s'y pose et sa fiche s'ouvre.
    private func chooseKnown(_ userId: String) {
        guard let pin = knownPins.first(where: { $0.id == userId }) else { return }
        model.deselect()
        camera.knownChosen(UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude),
                           bottomClearance: UnifiedMapCamera.clearance(occupied: Double(UnifiedMapKnownCard.height),
                                                                       mapHeight: mapHeight),
                           reduceMotion: reducesMotion)
        actions.sheet = .known(userId: userId)
    }

    /// Les amis connus qui ont leur page dans la rangée, dans l'ordre du rail : ceux dont l'épingle se peint.
    private var knownPageIds: [String] {
        let pinned = Set(knownPins.map(\.id))
        return UnifiedMapRailModel.knownOrder(knownLive.shownKnown).filter(pinned.contains)
    }

    /// Glisser jusqu'à un ami connu : la carte se pose sur sa dernière position, sa page reste dans la rangée.
    private func showKnownPage(_ userId: String) {
        guard let pin = knownPins.first(where: { $0.id == userId }) else { return }
        model.deselect()
        rowKnownId = userId
        selfPanel = .open
        camera.knownChosen(UnifiedMapPoint(latitude: pin.latitude, longitude: pin.longitude),
                           bottomClearance: selfCardClearance, reduceMotion: reducesMotion)
    }

    @ViewBuilder
    private func knownCard(_ userId: String, isPage: Bool = false) -> some View {
        if let pin = knownPins.first(where: { $0.id == userId }) {
            let reach = actions.handlers(for: userId)
            UnifiedMapKnownCard(
                pin: pin, face: faces[userId] ?? UnifiedMapPersonFace(name: pin.name, avatarURL: pin.avatarURL),
                canWithdraw: actions.hasSentMine(to: userId),
                onAsk: { Task { await LocationAskGestures.ask(userId) } },
                onWrite: reach.onWrite.map { write in { actions.sheet = nil; write() } },
                onCall: reach.onCall.map { call in { actions.sheet = nil; call() } },
                onWithdraw: { actions.sheet = nil; Task { await LocationAskGestures.withdraw(userId) } },
                isBlood: bloodIds.contains(userId), isPage: isPage)
        }
    }

    // MARK: - Les gestes

    /// UNE feuille, deux portes (#25032) : « Gérer » ouvre tout le monde — mes amis, et la plateforme par la recherche ;
    /// l'œil ouvre ceux qui me voient déjà, où « Arrêter » est à un geste.
    private func openSharing(_ door: UnifiedMapSharingDoor) {
        actions.sheet = .shareMine(
            UnifiedMapShareCandidates.make(recipients: viewerRecipients, links: circleLinks, directory: viewerPeople),
            door: door)
    }

    /// Les personnes de ma fiche et de la feuille de partage : celles qui me voient, et mes cercles d'Ami au Sang,
    /// nommées par l'annuaire (#21559, #21560).
    private func loadSharingPeople() async {
        let links = (try? await RelationsService.shared.links()) ?? []
        circleLinks = links
        let circle = links.filter { $0.effectiveLevel >= UnifiedMapShareCandidates.floor }.map(\.userId)
        viewerPeople = await UnifiedMapConfiguredPeople.live.people(for: Array(Set(recipientIds + circle)))
    }

    /// Le lieu de la zone ouverte, à la maille de sa cellule (#22641) : il remplace « Dans cette zone » dès qu'il est connu.
    private func nameZone() async {
        guard let zone = model.zone, let precision = UnifiedMapZoneSheetModel.namingPrecision(zone.cellSize) else { return }
        await places.resolve(at: zone.center, precision: precision)
    }

    /// Ceux qui me voient ; sans personne, les personnes de la carte, comme « Partager ma position ».
    private var viewerRecipients: [ShareMyLocationRecipient] {
        UnifiedMapViewerRecipients.make(viewerIds: recipientIds, pins: people.pins, ended: people.ended,
                                        someone: LocationMapCopy.someone, directory: viewerPeople,
                                        circle: { circleLevels.level(for: $0) })
    }

    /// Toucher ma position (épingle, tête du rail, poignée) : ma carte de configuration, et la carte vient sur moi —
    /// en ressort quand on y arrive en balayant les fiches. Sans position connue, le toucher la demande d'abord.
    private func openSelf(springs: Bool = false) {
        model.deselect()
        rowKnownId = nil
        selfPanel = .open
        guard let me = model.myPosition else {
            locate()
            return
        }
        camera.located(me, bottomClearance: selfCardClearance, reduceMotion: reducesMotion, springs: springs)
    }

    /// Le fantôme, comme dans mon profil : le geste se voit tout de suite, et se défait si la passerelle refuse.
    private func toggleGhost() {
        Task {
            let accepted = await ghost.toggle()
            guard !accepted else { return }
            FeedbackToastManager.shared.showError(ProfileActionsCopy.ghostFailed)
        }
    }

    /// « Activer ma position » : l'accès refusé ne se rend que dans les réglages du système ; sinon, la demande.
    private func enableLocation() {
        guard model.selfAccess == .refused else { return locate() }
        guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
        openURL(url)
    }

    /// Passer en liste replie ma carte : la liste est ce que je viens de demander.
    private func cyclePublicationMode() {
        model.cyclePublicationMode()
        guard model.publicationMode == .list else { return }
        selfPanel = .folded
    }

    private func stopSharingWithEveryone() {
        let viewerIds = recipientIds
        Task {
            for viewerId in viewerIds { _ = await sharing.stopSharing(with: viewerId) }
        }
    }

    private func touched(_ touch: UnifiedMapCanvasTouch) {
        switch touch {
        case .map(let point):
            model.touchedMap(at: point)
        case .stack(let ids):
            model.touchedCluster(ids: ids)
        case .zone(let point):
            model.touchedZonePin(at: point)
        case .publication(let id):
            model.touched(.publication)
            openPublication(id)
        }
    }

    private func choose(_ personId: String, by touch: UnifiedMapTouch) {
        model.touched(touch, personId: personId)
    }

    /// Toucher un groupe de personnes (#22664) : la carte s'en rapproche ; s'il tient en un point, sa première personne
    /// s'ouvre, et les fiches font défiler les autres.
    private func group(_ ids: [String]) {
        let members = people.pins.filter { ids.contains($0.id) }
            .map { ($0.id, UnifiedMapPoint(latitude: $0.latitude, longitude: $0.longitude)) }
        switch LocationMapGrouping.tap(members) {
        case .zoom: camera.grouped(members.map(\.1), reduceMotion: reducesMotion)
        case .select(let id): choose(id, by: .person)
        }
    }

    /// Ouvrir une publication quitte une carte présentée : le détail s'ouvrirait dessous.
    private func openPublication(_ id: String) {
        let router = router
        actions.leaving({ router.openPostDetail(id: id, from: .nearby) })?()
    }

    /// Le bouton « ma position », le « moi » du rail et l'invitation de la fiche : le seul chemin qui demande l'accès.
    private func locate() {
        Task {
            await model.locateMe()
            guard let me = model.myPosition else { return }
            camera.located(me, bottomClearance: selfCardClearance, reduceMotion: reducesMotion)
        }
    }

    /// Les fiches montées : leurs signaux servis, leur lieu, et ce que je peux leur demander.
    private func follow(_ personIds: Set<String>) {
        signals.follow(personIds)
        let pins = people.pins.filter { personIds.contains($0.id) }
        Task {
            await places.resolve(pins)
            for personId in personIds { await asks.prepare(personId) }
        }
    }

    // MARK: - Cycle de vie et valeurs

    private func appear() async {
        let presentStory = presentStory
        actions.bind(model: model, asks: asks, entryReach: entryReach, isPresented: isPresented,
                     leave: { dismiss() }, located: { locate() },
                     viewStory: presentStory.map { present in
                         { userId in present(StoryViewerRequest(id: userId, startAtFirstUnviewed: true, singleGroup: true)) }
                     })
        battery.start()
        if let personId = opening.personId { await asks.prepare(personId) }
        await model.appeared()
        if opening.sharedPlace != nil { actions.sheet = .place }
        guard opening.opensSharing else { return }
        await loadSharingPeople()
        selfPanel = .open
        openSharing(.manage)
    }

    private func settle(_ inputs: UnifiedMapCameraInputs) {
        camera.settle(opening: opening, me: inputs.me, people: inputs.people,
                      peopleAreSettled: inputs.peopleAreSettled, bottomClearance: selfCardClearance)
    }

    private var cameraInputs: UnifiedMapCameraInputs {
        UnifiedMapCameraInputs(
            me: model.myPosition,
            people: people.pins.map { UnifiedMapPoint(latitude: $0.latitude, longitude: $0.longitude) },
            peopleAreSettled: ![LoadState.idle, .loading, .cachedStale].contains(model.peopleState))
    }

    private var notices: UnifiedMapNotices {
        UnifiedMapNotices.make(peopleState: model.peopleState, publicationsState: model.publicationsState,
                               isOffline: model.isOffline, isLocationRefused: model.isLocationRefused)
    }

    private var mounted: UnifiedMapStage {
        UnifiedMapStage.make(mode: model.publicationMode, focus: model.focus, selectedPersonId: model.selectedPersonId,
                             rail: model.rail, zoneCount: model.zones.count, publicationCount: model.listPublications.count,
                             selfPanel: selfPanel)
    }

    /// Ma carte ouverte couvre le bas : le cadrage se pose au-dessus, pour qu'elle ne masque pas mon épingle. La part se
    /// mesure sur la carte et sur ma fiche réelles (#22231).
    private var selfCardClearance: Double {
        selfPanel == .open ? UnifiedMapCamera.clearance(occupied: selfCardHeight, mapHeight: mapHeight) : 0
    }

    private var reducesMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    /// ⌘1, ⌘2, ⌘3 choisissent l'affichage ; ↑ et ↓ passent à la personne voisine (#22642).
    private var keyCommands: some View {
        ZStack {
            ForEach(1...3, id: \.self) { digit in
                if let mode = UnifiedMapKeys.mode(digit: digit) {
                    Button(UnifiedMapPublicationCopy.mode(mode)) { model.choosePublicationMode(mode) }
                        .keyboardShortcut(KeyEquivalent(Character(String(digit))), modifiers: .command)
                }
            }
            Button(UnifiedMapPeopleCopy.previousPerson) { model.step(.previous) }
                .keyboardShortcut(.upArrow, modifiers: [])
            Button(UnifiedMapPeopleCopy.nextPerson) { model.step(.next) }
                .keyboardShortcut(.downArrow, modifiers: [])
        }
        .opacity(0)
        .accessibilityHidden(true)
        .allowsHitTesting(false)
    }

    private var selfFace: UnifiedMapPersonFace {
        myFace ?? UnifiedMapPersonFace(name: UnifiedMapSelfCopy.title)
    }

    /// Ce que ma poignée dit : rien quand « qui me voit » le dit déjà en tête de carte.
    private var selfHandleStatus: UnifiedMapSelfStatus? {
        UnifiedMapSelfCopy.handleStatus(selfModel, given: model.selfAccess, locale: locale)
    }

    private var myId: String? { AuthManager.shared.currentUser?.id }

    /// Mon visage, sur mon épingle, en tête du rail et sur ma fiche.
    private var myFace: UnifiedMapPersonFace? {
        guard let user = AuthManager.shared.currentUser else { return nil }
        return UnifiedMapPersonFace.mine(user, storyState: storyRing(user.id))
    }

    private var selfModel: UnifiedMapSelfCardModel {
        let roster = sharing.roster.pruned(now: Date())
        let shares = roster.recipients.compactMap { recipient -> UnifiedMapSelfShare? in
            roster.entry(for: recipient.userId).map { entry in
                UnifiedMapSelfShare(userId: recipient.userId, precision: entry.precision,
                                    until: entry.isOpenEnded ? nil : entry.until)
            }
        }
        return UnifiedMapSelfCardModel.make(shares: shares, known: viewerRecipients, someone: LocationMapCopy.someone,
                                            sharesBattery: roster.sharesBattery, isFixedPoint: roster.isFixedPoint,
                                            bloods: bloodIds, isGhost: ghost.isGhost, now: Date())
    }

    /// Mes Sangs : ils me voient en direct par défaut, sauf en fantôme (#24113).
    private var bloodIds: [String] {
        circleLinks.filter { $0.effectiveLevel == .blood }.map(\.userId)
    }

    private var faces: [String: UnifiedMapPersonFace] {
        UnifiedMapPersonFace.known(knownPins, now: Date()).merging(
            UnifiedMapPersonFace.faces(pins: people.pins, ended: people.ended,
                                       spoken: UnifiedMapPeopleCopy.railSpoken(railCards, now: Date(), locale: locale),
                                       storyState: storyRing,
                                       ring: UnifiedMapPersonFace.servedRing(of: people.pins)),
            uniquingKeysWith: { _, onMap in onMap })
    }

    /// Le contour de story : celui que la porte sert, sinon celui du rail de stories (#21406).
    private var storyRing: (String) -> StoryRingState {
        UnifiedMapPersonFace.storyState(given: storyState, tray: storyTray)
    }

    /// Les fiches du rail, dans son ordre : la rangée et ce que le rail dit au lecteur d'écran.
    private var railCards: [UnifiedMapPersonCardModel] {
        UnifiedMapPersonCardModel.row(rail: model.rail, pins: people.pins, place: { places.name(for: $0) },
                                      me: model.myPosition, isOffline: model.isOffline, served: { served($0) })
    }

    private var selectedPin: SharedLocationPin? {
        model.selectedPersonId.flatMap { id in people.pins.first { $0.id == id } }
    }

    private var recipientIds: [String] {
        sharing.roster.pruned(now: Date()).recipients.map(\.userId)
    }

    private var myFix: SharedLocationFix? {
        model.myPosition.flatMap { SharedLocationFix(latitude: $0.latitude, longitude: $0.longitude) }
    }

    private func served(_ personId: String) -> UnifiedMapCardServed {
        var served = signals.served(personId)
        served.sharesMineByDefault = asks.positionIsSharedByDefault(personId)
        served.canAskExtend = asks.canAsk(personId)
        served.hasAskedExtend = asks.hasAsked(personId)
        served.sentMine = actions.hasSentMine(to: personId)
        return served
    }

    private static func railHeight(entries: Int) -> CGFloat {
        let shown = CGFloat(min(entries, railVisibleEntries))
        return shown * (UnifiedMapPeopleRail.entryHeight + MeeshySpacing.xsPlus) + MeeshySpacing.sm * 2
    }
}
