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
    let onStaffTool: (() -> Void)?
    /// Le contour de story de chaque personne, là où l'hôte le sert.
    let storyState: (String) -> StoryRingState

    @StateObject private var model: UnifiedMapViewModel

    init(opening: UnifiedMapOpening, isPresented: Bool, entryReach: UnifiedMapEntryReach? = nil,
         onStaffTool: (() -> Void)? = nil, storyState: @escaping (String) -> StoryRingState = { _ in .none }) {
        self.opening = opening
        self.isPresented = isPresented
        self.entryReach = entryReach
        self.onStaffTool = onStaffTool
        self.storyState = storyState
        _model = StateObject(wrappedValue: UnifiedMapViewModel(entry: opening.entry))
    }

    var body: some View {
        UnifiedMapStageView(opening: opening, isPresented: isPresented, entryReach: entryReach,
                            onStaffTool: onStaffTool, storyState: storyState, model: model, people: model.people,
                            sharing: SharedLocationSharingHolder.center(), asks: SharedLocationAskHolder.center())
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
    @State private var camera = UnifiedMapCamera()
    @State private var selfIsOpen = false
    @State private var viewerPeople: [String: CirclePerson] = [:]
    @State private var circleLinks: [RelationLink] = []
    @Environment(\.dismiss) private var dismiss
    @Environment(\.avatarCircleLevels) private var circleLevels
    @Environment(\.routerCommands) private var router

    static let zoneListMaximumHeight: CGFloat = 280
    static let railVisibleEntries = 7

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
            }
        }
        .task { await appear() }
        .task(id: recipientIds) { await loadSharingPeople() }
        .adaptiveOnChange(of: model.peopleFocus, initial: true) { _, flight in camera.personChosen(flight) }
        .adaptiveOnChange(of: cameraInputs, initial: true) { _, inputs in settle(inputs) }
        .sheet(isPresented: zoneIsOpen) { zoneSheet }
        .sheet(item: $actions.sheet) { sheet in presented(sheet) }
    }

    // MARK: - La carte et ce qui se pose dessus

    private func stage(_ layout: UnifiedMapLayout) -> some View {
        Color.clear
            .background { map.ignoresSafeArea() }
            .overlay(alignment: .top) { topChrome.meeshyGlassTone(.onLight) }
            .overlay(alignment: .leading) {
                if layout == .compact, mounted.showsRail { railSide }
            }
            .overlay(alignment: .trailing) { buttons.meeshyGlassTone(.onLight) }
            .overlay(alignment: .bottom) { bottom }
    }

    private var map: some View {
        ZStack {
            UnifiedMapCanvas(patches: model.densityPatches, cellSize: model.cellSize,
                             densityOpacity: mounted.densityOpacity, pins: model.publicationPins,
                             zonePins: model.zonePins,
                             style: model.style, focus: camera.focus, onViewport: { viewport.publish($0) },
                             onFrameSettled: { model.frameChanged($0) }, onTouch: { touched($0) })
            UnifiedMapPeoplePins(
                holder: viewport, pins: people.pins, selectedId: model.selectedPersonId, me: myFix,
                meShare: LocationMapOwnShare.resolve(recipientIds: recipientIds, focusedUserId: model.selectedPersonId),
                meFace: myFace, meId: myId, meIsSelected: mounted.showsSelfCard, isOffline: model.isOffline,
                dress: LocationMapPinDress(storyState: storyState, ring: { _ in nil }),
                onSelect: { choose($0, by: .person) }, onSelectMe: { openSelf() })
        }
    }

    private var topChrome: some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                MeeshyGlassButton(systemImage: isPresented ? "chevron.down" : "chevron.backward",
                                  label: isPresented ? LocationMapCopy.close : LocationMapCopy.back, size: .s44,
                                  action: { dismiss() })
                    .accessibilityIdentifier("unifiedMap.close")
                Spacer(minLength: 0)
                if let count = UnifiedMapViewers.count(recipients: recipientIds.count) {
                    UnifiedMapViewersCapsule(count: count, onOpen: { openSharing() })
                }
            }
            UnifiedMapKindChips(enabled: model.enabledKinds, onToggle: { model.toggle($0) })
            UnifiedMapNoticeStack(banners: notices.banners, onRetry: { layer in Task { await model.retry(layer) } })
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    private var railEntries: [UnifiedMapRailEntry] {
        UnifiedMapRailModel.entries(rail: model.rail, ended: people.ended.map(\.id), selected: model.selectedPersonId)
    }

    private var railSide: some View {
        let entries = railEntries
        return UnifiedMapPeopleRail(isExpanded: model.focus.expandsRail, entries: entries, faces: faces, me: myFace,
                                    onMe: { openSelf() }, onPerson: { choose($0, by: .rail) },
                                    onEnded: { actions.ask($0, kind: .reask) }, onExpand: { model.touched(.rail) })
            .frame(height: model.focus.expandsRail ? Self.railHeight(entries: entries.count) : nil)
            .padding(.leading, MeeshySpacing.sm)
    }

    private var buttons: some View {
        VStack(spacing: MeeshySpacing.sm) {
            UnifiedMapFloatingButtons(mode: model.publicationMode, style: model.style,
                                      isLocationRefused: model.isLocationRefused,
                                      onCycleMode: { model.cyclePublicationMode() },
                                      onCycleStyle: { model.cycleStyle() }, onLocate: { locate() })
            if let onStaffTool {
                MeeshyGlassButton(systemImage: "binoculars.fill", label: UnifiedMapScreenCopy.staffDiscover,
                                  size: .s44, action: onStaffTool)
                    .accessibilityIdentifier("unifiedMap.button.staff")
            }
        }
        .padding(.trailing, MeeshySpacing.lg)
    }

    // MARK: - Le bas : ma fiche, les fiches, la liste des zones — ou rien

    @ViewBuilder
    private var bottom: some View {
        if mounted.showsSelfCard {
            selfCard.padding(MeeshySpacing.lg)
        } else if mounted.showsZoneList {
            zoneList
        } else if mounted.showsCards {
            cards
        }
    }

    /// Ma fiche : ce que je partage et avec qui, ce qui part avec, et les réglages sous le pouce.
    private var selfCard: some View {
        LivePresence {
            UnifiedMapSelfCard(
                model: selfModel, userId: myId ?? "", face: myFace ?? UnifiedMapPersonFace(name: UnifiedMapSelfCopy.title),
                faces: UnifiedMapPersonFace.viewerFaces(
                    ids: recipientIds, directory: viewerPeople, onMap: faces, storyState: storyState,
                    presence: { PresenceManager.shared.knownPresenceState(for: $0) }),
                handlers: UnifiedMapSelfHandlers(
                    onManage: { openSharing() },
                    onViewer: { viewerId in
                        actions.sheet = .shareMine(viewerRecipients.filter { $0.userId.lowercased() == viewerId.lowercased() })
                    },
                    onStopAll: { stopSharingWithEveryone() },
                    onSettings: { actions.sheet = .settings },
                    onClose: { selfIsOpen = false }))
        }
    }

    private var cards: some View {
        UnifiedMapPersonCardRow(
            cards: UnifiedMapPersonCardModel.row(rail: model.rail, pins: people.pins,
                                                 place: { places.name(for: $0) }, me: model.myPosition,
                                                 isOffline: model.isOffline, served: { served($0) }),
            faces: faces, selectedId: model.selectedPersonId,
            onSettle: { choose($0, by: .rail) }, onDismiss: { model.deselect() },
            onMounted: { follow($0) }, handlers: { actions.handlers(for: $0) })
            .padding(.bottom, MeeshySpacing.lg)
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
        Binding(get: { model.zone != nil }, set: { isOpen in
            guard !isOpen else { return }
            model.closedZone()
        })
    }

    @ViewBuilder
    private var zoneSheet: some View {
        if let zone = model.zone {
            UnifiedMapZoneSheet(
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
                .presentationDetents([.medium, .large])
        }
    }

    @ViewBuilder
    private func presented(_ sheet: UnifiedMapScreenSheet) -> some View {
        switch sheet {
        case .shareMine(let recipients):
            ShareMyLocationSheet(recipients: recipients)
        case .history(let userId, let name):
            BloodLocationScreen(userId: userId, displayName: name)
        case .settings:
            UnifiedMapLocationSettingsSheet()
        }
    }

    // MARK: - Les gestes

    /// La capsule « N personnes voient ta position » ouvre le partage de CELLES-LÀ : une seule, et « Arrêter » est à
    /// un geste.
    private func openSharing() {
        actions.sheet = .shareMine(
            UnifiedMapShareCandidates.make(recipients: viewerRecipients, links: circleLinks, directory: viewerPeople))
    }

    /// Les personnes de ma fiche et de la feuille de partage : celles qui me voient, et mes cercles d'Ami au Sang,
    /// nommées par l'annuaire (#21559, #21560).
    private func loadSharingPeople() async {
        let links = (try? await RelationsService.shared.links()) ?? []
        circleLinks = links
        let circle = links.filter { $0.effectiveLevel >= UnifiedMapShareCandidates.floor }.map(\.userId)
        viewerPeople = await CirclePeopleDirectory.shared.people(for: Array(Set(recipientIds + circle)))
    }

    /// Ceux qui me voient ; sans personne, les personnes de la carte, comme « Partager ma position ».
    private var viewerRecipients: [ShareMyLocationRecipient] {
        UnifiedMapViewerRecipients.make(viewerIds: recipientIds, pins: people.pins, ended: people.ended,
                                        someone: LocationMapCopy.someone, directory: viewerPeople,
                                        circle: { circleLevels.level(for: $0) })
    }

    /// Toucher ma position (épingle ou tête du rail) : ma fiche, et la carte vient sur moi. Sans position connue, le
    /// toucher la demande d'abord.
    private func openSelf() {
        guard let me = model.myPosition else {
            locate()
            return
        }
        model.deselect()
        selfIsOpen = true
        camera.located(me)
    }

    private func stopSharingWithEveryone() {
        let viewerIds = recipientIds
        Task {
            for viewerId in viewerIds { _ = await sharing.stopSharing(with: viewerId) }
        }
    }

    private func touched(_ touch: UnifiedMapCanvasTouch) {
        selfIsOpen = false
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
        selfIsOpen = false
        model.touched(touch, personId: personId)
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
            camera.located(me)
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
        actions.bind(model: model, asks: asks, entryReach: entryReach, isPresented: isPresented,
                     leave: { dismiss() }, located: { locate() })
        if let personId = opening.personId { await asks.prepare(personId) }
        await model.appeared()
        guard opening.opensSharing else { return }
        await loadSharingPeople()
        if model.myPosition != nil { openSelf() }
        openSharing()
    }

    private func settle(_ inputs: UnifiedMapCameraInputs) {
        camera.settle(opening: opening, me: inputs.me, people: inputs.people,
                      peopleAreSettled: inputs.peopleAreSettled)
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
                             rail: model.rail, railEntryCount: railEntries.filter { $0.kind != .me }.count,
                             zoneCount: model.zones.count, publicationCount: model.listPublications.count,
                             selfIsOpen: selfIsOpen,
                             hasMyPosition: model.myPosition != nil)
    }

    private var myId: String? { AuthManager.shared.currentUser?.id }

    /// Mon visage, sur mon épingle, en tête du rail et sur ma fiche.
    private var myFace: UnifiedMapPersonFace? {
        guard let user = AuthManager.shared.currentUser else { return nil }
        return UnifiedMapPersonFace(name: user.displayName ?? user.username, avatarURL: user.avatar,
                                    storyState: storyState(user.id))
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
                                            now: Date())
    }

    private var faces: [String: UnifiedMapPersonFace] {
        UnifiedMapPersonFace.faces(pins: people.pins, ended: people.ended, spoken: [:], storyState: storyState,
                                   ring: { _ in nil })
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
        return served
    }

    private static func railHeight(entries: Int) -> CGFloat {
        let shown = CGFloat(min(entries, railVisibleEntries))
        return shown * (MeeshyControlSize.tapTarget + MeeshySpacing.xsPlus) + MeeshySpacing.sm * 2
    }
}
