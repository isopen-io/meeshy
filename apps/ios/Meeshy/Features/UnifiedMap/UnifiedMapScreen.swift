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
/// boutons flottants, et en bas ce que le moment appelle : la rangée de fiches, la liste des zones, ou un état vide.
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
    @State private var absentDismissed = false
    @Environment(\.dismiss) private var dismiss
    @Environment(\.routerCommands) private var router

    static let zoneListMaximumHeight: CGFloat = 280
    static let railVisibleEntries = 7

    var body: some View {
        GeometryReader { proxy in
            let layout = UnifiedMapLayout.make(width: Double(proxy.size.width))
            HStack(spacing: 0) {
                if layout == .column {
                    UnifiedMapPeopleColumn(
                        rows: UnifiedMapColumnRow.rows(rail: model.rail, pins: people.pins, me: model.myPosition,
                                                       selected: model.selectedPersonId),
                        faces: faces, emptyText: notices.showsEmptyFriends ? LocationMapCopy.emptyTitle : nil,
                        onPerson: { choose($0, by: .rail) })
                        .frame(width: CGFloat(UnifiedMapLayout.columnWidth))
                        .background(.regularMaterial)
                    Divider()
                }
                stage(layout)
            }
        }
        .task { await appear() }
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
                if layout == .compact { railSide }
            }
            .overlay(alignment: .trailing) { buttons.meeshyGlassTone(.onLight) }
            .overlay(alignment: .bottom) { bottom }
    }

    private var map: some View {
        ZStack {
            UnifiedMapCanvas(patches: model.densityPatches, cellSize: model.cellSize,
                             densityOpacity: model.focus.densityOpacity, pins: model.publicationPins,
                             style: model.style, focus: camera.focus, onViewport: { viewport.publish($0) },
                             onFrameSettled: { model.frameChanged($0) }, onTouch: { touched($0) })
            UnifiedMapPeoplePins(
                holder: viewport, pins: people.pins, selectedId: model.selectedPersonId, me: myFix,
                meShare: LocationMapOwnShare.resolve(recipientIds: recipientIds, focusedUserId: model.selectedPersonId),
                isOffline: model.isOffline, dress: LocationMapPinDress(storyState: storyState, ring: { _ in nil }),
                onSelect: { choose($0, by: .person) })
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
            if let emptiness = publicationsEmptiness, !mounted.showsZoneList {
                MeeshyNote(UnifiedMapScreenCopy.emptyPublications(emptiness), kind: .info,
                           lead: .systemImage(UnifiedMapScreenCopy.emptyPublicationsSymbol(emptiness)), announces: true)
                    .accessibilityIdentifier("unifiedMap.empty.publications")
            }
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.sm)
    }

    @ViewBuilder
    private var railSide: some View {
        if notices.showsRailSkeleton {
            UnifiedMapRailSkeleton().padding(.leading, MeeshySpacing.sm)
        } else {
            let entries = UnifiedMapRailModel.entries(rail: model.rail, ended: people.ended.map(\.id),
                                                      selected: model.selectedPersonId)
            UnifiedMapPeopleRail(isExpanded: model.focus.expandsRail, entries: entries, faces: faces, me: nil,
                                 onMe: { locate() }, onPerson: { choose($0, by: .rail) },
                                 onEnded: { actions.ask($0, kind: .reask) }, onExpand: { model.touched(.rail) })
                .frame(height: model.focus.expandsRail ? Self.railHeight(entries: entries.count) : nil)
                .padding(.leading, MeeshySpacing.sm)
        }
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

    // MARK: - Le bas : fiches, liste des zones, états vides

    @ViewBuilder
    private var bottom: some View {
        if mounted.showsZoneList {
            zoneList
        } else if mounted.showsCards {
            cards
        } else if let absent = mounted.absentPersonId {
            absentCard(absent).padding(MeeshySpacing.lg)
        } else if notices.showsEmptyFriends, model.focus == .friends {
            emptyFriendsCard.padding(MeeshySpacing.lg)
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
            UnifiedMapZoneList(zones: model.zones, enabled: model.enabledKinds, me: model.myPosition,
                               emptyText: zonesEmptyText, onOpen: { model.openZone($0) })
                .padding(MeeshySpacing.lg)
        }
        .frame(maxHeight: Self.zoneListMaximumHeight)
        .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl), tone: .theme)
        .padding(MeeshySpacing.lg)
    }

    /// La personne attendue ne me partage pas sa position : le dire, et offrir de redemander ou de partager la mienne.
    private func absentCard(_ personId: String) -> some View {
        let name = opening.displayName.isEmpty ? LocationMapCopy.someone : opening.displayName
        let shareMine = MeeshyStateBlockAction(title: LocationMapCopy.shareMine, systemImage: "mappin.and.ellipse") {
            actions.sheet = .shareMine([ShareMyLocationRecipient(userId: personId, name: name, circle: nil)])
        }
        let reask = reaskAction(personId, title: SharedLocationAskWording.askHim)
        return UnifiedMapEmptyCard(title: LocationMapCopy.notSharingTitle(name: name),
                                   message: LocationMapCopy.notSharingMessage, primary: reask ?? shareMine,
                                   secondary: reask == nil ? nil : shareMine, glyph: "location.slash",
                                   onClose: { absentDismissed = true })
    }

    /// Personne ne me partage sa position (planche E1) : partager la mienne, ou redemander à qui vient d'arrêter.
    private var emptyFriendsCard: some View {
        let recent = people.ended
        let shareMine: MeeshyStateBlockAction? = recent.isEmpty ? nil : MeeshyStateBlockAction(
            title: LocationMapCopy.shareMine, systemImage: "mappin.and.ellipse"
        ) {
            actions.sheet = .shareMine(recent.map {
                ShareMyLocationRecipient(userId: $0.id, name: $0.name, circle: $0.circle, avatarURL: $0.avatarURL)
            })
        }
        let reask = recent.first { asks.canAsk($0.id) }.flatMap { person in
            reaskAction(person.id, title: SharedLocationAskWording.ask(name: person.name))
        }
        let exits = UnifiedMapEmptyFriendsExits.resolve(shareMine: shareMine, reask: reask,
                                                         circles: circlesAction)
        return UnifiedMapEmptyCard(title: LocationMapCopy.emptyTitle, message: LocationMapCopy.emptyMessage,
                                   primary: exits.primary, secondary: exits.secondary, glyph: "map", onClose: nil)
    }

    /// Personne à qui redemander ni avec qui partager depuis la carte (#21397) : mes cercles, où je choisis avec qui
    /// partager ma position. E1 n'est jamais sans sortie.
    private var circlesAction: MeeshyStateBlockAction {
        let router = router
        let open = actions.leaving({ router.push(.contacts(.circles)) })
        return MeeshyStateBlockAction(title: UnifiedMapScreenCopy.shareWithCircles, systemImage: "person.2") { open?() }
    }

    /// Ce que dit la liste des zones vide : les types éteints d'abord, sinon un cadre sans zone.
    private var zonesEmptyText: String {
        model.enabledKinds.isEmpty ? UnifiedMapScreenCopy.emptyPublications(.everyKindOff)
            : UnifiedMapScreenCopy.zonesEmpty
    }

    /// « Redemander » : seulement à qui a partagé avec moi il y a peu (la passerelle ne sert pas la demande sinon).
    private func reaskAction(_ personId: String, title: String) -> MeeshyStateBlockAction? {
        guard people.ended.contains(where: { $0.id.lowercased() == personId.lowercased() }), asks.canAsk(personId) else {
            return nil
        }
        let asked = asks.hasAsked(personId)
        return MeeshyStateBlockAction(title: asked ? SharedLocationAskWording.asked : title,
                                      systemImage: asked ? "checkmark" : "hand.wave") {
            guard !asked else { return }
            actions.ask(personId, kind: .reask)
        }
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
        }
    }

    // MARK: - Les gestes

    /// La capsule « N personnes voient ta position » ouvre le partage de CELLES-LÀ : une seule, et « Arrêter » est à
    /// un geste.
    private func openSharing() {
        actions.sheet = .shareMine(UnifiedMapViewerRecipients.make(
            viewerIds: recipientIds, pins: people.pins, ended: people.ended, someone: LocationMapCopy.someone))
    }

    private func touched(_ touch: UnifiedMapCanvasTouch) {
        switch touch {
        case .map(let point):
            model.touchedMap(at: point)
        case .stack(let ids):
            model.touchedCluster(ids: ids)
        case .publication(let id):
            model.touched(.publication)
            openPublication(id)
        }
    }

    private func choose(_ personId: String, by touch: UnifiedMapTouch) {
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
                               isOffline: model.isOffline, isLocationRefused: model.isLocationRefused,
                               railCount: model.rail.count)
    }

    private var publicationsEmptiness: UnifiedMapPublicationsEmptiness? {
        UnifiedMapPublicationsEmptiness.resolve(
            focus: model.focus, state: model.publicationsState, enabledKinds: model.enabledKinds,
            hasPublications: !model.densityPatches.isEmpty || !model.publicationPins.isEmpty)
    }

    private var mounted: UnifiedMapStage {
        UnifiedMapStage.make(mode: model.publicationMode, focus: model.focus, selectedPersonId: model.selectedPersonId,
                             rail: model.rail, opening: opening, peopleState: model.peopleState,
                             absentDismissed: absentDismissed)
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
