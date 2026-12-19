import SwiftUI
import MeeshySDK
import MeeshyUI

/// Une personne à qui je peux montrer ma position, et le cercle servi qui la qualifie.
nonisolated struct ShareMyLocationRecipient: Identifiable, Equatable, Sendable {
    let userId: String
    let name: String
    let circle: RelationLevel?
    var avatarURL: String? = nil
    var username: String? = nil
    var reach: ShareMyLocationReach = .map

    var id: String { userId }
}

/// PARTAGER MA POSITION (#18872, planche Carte-Partage), faite du kit. Une seule zone défile (#24829) : la liste des
/// personnes à cocher (plusieurs personnes, depuis la carte de mes proches, #22733), ou la personne seule. En bas, la barre
/// d'action reste visible quelle que soit la longueur de la liste : la durée en puces, la capsule qui résume la précision
/// et les options (et ouvre leurs réglages), puis « Partager ». Pendant le partage, la feuille dit jusqu'à quand et
/// « Arrêter » est à un geste. La précision s'ouvre sur la ville, ou sur l'exact en réponse à une demande
/// (`SharedLocationShareOrigin`, #24087). Rien ne part avant le geste ; la passerelle tronque, ce client ne floute rien.
struct ShareMyLocationSheet: View {
    let recipients: [ShareMyLocationRecipient]
    private let recentStore: ShareRecentRecipientsProviding
    /// Le trajet du compte (#24709) : posé au geste « Partager », jamais avant.
    private let journeys: SharedLocationJourneyStore

    /// Le fantôme me masque à tous : « Me voient » le dit, plutôt que de lister des personnes qui ne voient rien.
    private let isGhost: Bool
    /// « Gérer » de la carte unifiée : la liste s'ouvre toujours, et la recherche atteint la plateforme (#25032).
    private let searchesPlatform: Bool

    @ObservedObject private var center: SharedLocationSharingCenter
    /// « Tous » pour ajouter une personne au partage, « Me voient » pour qui me voit, depuis quand, jusqu'à quand.
    @State private var tab: ShareMyLocationTab
    @State private var chosen: Set<String>
    /// Les personnes de la plateforme que la recherche a rencontrées : on peut les choisir, puis chercher quelqu'un d'autre.
    @State private var met: [ShareMyLocationRecipient] = []
    @State private var recents: [String]
    @State private var chosenTerm: SharedLocationShareTerm = .bounded(.oneHour)
    @State private var precision: SharedLocationPrecision
    /// Les réglages (précision, options) ouverts depuis la capsule de la barre.
    @State private var showsSettings = false
    /// « Prévenir » (planche : activé) et « Partager aussi ma batterie » (coupé, ou l'accord du partage en cours).
    @State private var notify = true
    @State private var battery: Bool
    @State private var alsoInConversations = LiveLocationAlsoInConversations.isOnByDefault
    /// La position m'est refusée par le téléphone (planche `Etat-Erreur` vue 5) : le bloc d'état remplace le formulaire
    /// jusqu'au retour dans l'app après l'avoir quittée (les Réglages), où le formulaire revient pour un nouvel essai.
    @State private var denial = ShareMyLocationDenial()
    /// « Choisir sur la carte » (#19558) : la feuille partage le point que l'épingle désigne, jamais un relevé.
    @State private var choosingPoint = false
    @State private var pointViewport: LocationMapViewport?
    /// Le partage montre un point choisi (#20087) : « Partager » demande avant d'y montrer la position réelle.
    /// La question « Montrer ta position réelle ? » en cours, et le partage qu'elle décrit (#20127).
    @State private var askedReplacement: SharedLocationPointReplacement?
    /// Ma position déjà connue, pour la seule pilule « De passage à » (#19560) : jamais un relevé de plus.
    @State private var me: SharedLocationFix?
    /// « Jusqu'à l'arrivée » (#24709) : la destination choisie, qui ne quitte jamais l'appareil.
    @State private var destination: SharedLocationJourney?
    @State private var choosingDestination = false
    @StateObject private var places = LocationPlaceNamer()
    @Environment(\.scenePhase) private var scenePhase
    @Environment(\.openURL) private var openURL
    @Environment(\.dismiss) private var dismiss
    @Environment(\.locale) private var locale
    private var theme: ThemeManager { ThemeManager.shared }

    init(recipients: [ShareMyLocationRecipient], center: SharedLocationSharingCenter = SharedLocationSharingHolder.center(),
         recents: ShareRecentRecipientsProviding = ShareRecentRecipientsStore.current(),
         origin: SharedLocationShareOrigin = .spontaneous,
         journeys: SharedLocationJourneyStore = SharedLocationSharingHolder.journeys(), isGhost: Bool = false,
         opening: ShareMyLocationTab? = nil, searchesPlatform: Bool = false) {
        self.recipients = recipients
        self.isGhost = isGhost
        self.searchesPlatform = searchesPlatform
        _tab = State(initialValue: opening
            ?? ShareMyLocationTab.opening(isSharing: center.roster.pruned(now: Date()).hasRecipients))
        self.journeys = journeys
        _destination = State(initialValue: journeys.current)
        _precision = State(initialValue: origin.preselectedPrecision)
        self.recentStore = recents
        _recents = State(initialValue: recipients.count > 1 || searchesPlatform ? recents.recent() : [])
        _center = ObservedObject(wrappedValue: center)
        _chosen = State(initialValue: recipients.count == 1 && !searchesPlatform ? Set(recipients.map(\.userId)) : [])
        _battery = State(initialValue: center.roster.sharesBattery)
    }

    private var layout: ShareMyLocationSheetLayout {
        ShareMyLocationSheetLayout.of(recipientCount: recipients.count, isSharing: activeShare != nil,
                                      isDenied: denial.isDenied, choosingPoint: choosingPoint,
                                      searchesPlatform: searchesPlatform)
    }

    /// La personne seule : une feuille ouverte pour une personne, jamais celle de « Gérer ».
    private var single: ShareMyLocationRecipient? {
        recipients.count == 1 && !searchesPlatform ? recipients.first : nil
    }

    /// Tous ceux qu'on peut choisir : ceux que l'hôte propose, puis ceux que la recherche a trouvés sur la plateforme.
    private var offered: [ShareMyLocationRecipient] {
        let proposed = Set(recipients.map(\.userId))
        return recipients + met.filter { !proposed.contains($0.userId) }
    }

    private var chosenPeople: [ShareMyLocationRecipient] {
        offered.filter { chosen.contains($0.userId) }
    }

    var body: some View {
        content
            .safeAreaInset(edge: .bottom, spacing: 0) {
                if layout.pinsActionBar(on: tab) { actionBar }
            }
            .presentationDetents([.large])
            .presentationDragIndicator(.visible)
            .adaptiveOnChange(of: scenePhase) { _, phase in
                denial = denial.next(phase)
            }
            .sheet(isPresented: $showsSettings) {
                ShareMyLocationSettingsSheet(precision: $precision, notify: $notify, battery: $battery,
                                             alsoInConversations: $alsoInConversations,
                                             chosenNames: chosenNames, offersOptions: offersOptions)
            }
            .sheet(isPresented: $choosingDestination) {
                LocationPickerView(accentColor: MeeshyColors.brandPrimaryHex) { place in
                    destination = SharedLocationJourney(place: place, now: Date())
                    choosingDestination = false
                }
            }
            .confirmationDialog(ShareMyLocationCopy.replacePointTitle, isPresented: asksToReplacePoint,
                                titleVisibility: .visible, presenting: askedReplacement) { asked in
                Button(ShareMyLocationCopy.replacePointConfirm) { Task { await share(replacing: asked) } }
                Button(ShareMyLocationCopy.replacePointKeep, role: .cancel) {}
            } message: { asked in
                Text(ShareMyLocationCopy.replacePointMessage(asked.audience(knownNames: recipients.map { ($0.userId, $0.name) })))
            }
            .task { me = LocationMapOwnPosition.lastKnown() }
    }

    @ViewBuilder
    private var content: some View {
        switch layout {
        case .sharing:
            scrolling { if let sharing = activeShare { activeSection(sharing) } }
        case .denied:
            scrolling { deniedState }
        case .form(listsPeople: true):
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                    header
                    tabs
                }
                .padding([.horizontal, .top], MeeshySpacing.xl)
                switch tab {
                case .all:
                    ShareMyLocationRecipientPicker(recipients: recipients + met.filter { chosen.contains($0.userId) },
                                                   recents: recents, chosen: chosen,
                                                   onToggle: { chosen.formSymmetricDifference([$0]) },
                                                   searchesPlatform: searchesPlatform && !choosingPoint,
                                                   onFound: meet) {
                        if choosingPoint { ShareMyLocationPointCard(precision: precision, viewport: $pointViewport) }
                        arrivalNote
                    }
                case .seeing:
                    ShareMySeeingList(rows: seeing, isGhost: isGhost, sharesBattery: center.roster.sharesBattery,
                                      isBusy: center.isBusy, onStop: { userId in Task { await stop(with: userId) } })
                }
            }
        case .form(listsPeople: false):
            scrolling {
                if choosingPoint { ShareMyLocationPointCard(precision: precision, viewport: $pointViewport) }
                arrivalNote
                MeeshyNote(ShareMyLocationCopy.visibleWithin(names: chosenNames,
                                                             meters: LocationMapRules.visibleRadiusMeters(for: precision),
                                                             locale: locale),
                           lead: .systemImage("eye"))
                MeeshyNote(ShareMyLocationCopy.footnote, lead: MeeshyNoteLead.none)
            }
        }
    }

    private var tabs: some View {
        MeeshySegmented(ShareMySeeingCopy.tabsLabel, selection: $tab,
                        options: ShareMyLocationTab.allCases.map { tab in
                            MeeshySegmentedOption(id: tab, title: ShareMySeeingCopy.title(tab, seeing: seeing.count, locale: locale))
                        }, role: .tabs, tone: .theme)
            .accessibilityIdentifier("sharedLocation.share.tabs")
    }

    /// Ceux qui me voient : mes partages en cours, et mes Sangs, qui me voient sans partage.
    private var seeing: [ShareMySeeingRow] {
        let now = Date()
        return ShareMySeeing.rows(shares: ShareMySeeing.shares(of: center.roster, now: now), known: recipients,
                                  someone: LocationMapCopy.someone, isGhost: isGhost, now: now)
    }

    /// L'heure d'arrivée ne se sert qu'en précision exacte : la feuille le dit quand la précision choisie la cache.
    @ViewBuilder
    private var arrivalNote: some View {
        if ShareMyLocationArrivalChip.warnsExactOnly(destination: destination, precision: precision) {
            MeeshyNote(ShareMyLocationArrivalCopy.exactOnly, lead: .systemImage("flag.checkered"))
        }
    }

    /// Le défilement des formes courtes : l'en-tête, puis le contenu de la forme.
    private func scrolling<Content: View>(@ViewBuilder _ body: () -> Content) -> some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                header
                body()
            }
            .padding(MeeshySpacing.xl)
        }
    }

    /// Planche `Etat-Erreur` cas 5 : « Ouvrir les réglages », et « Choisir sur la carte » dès que la passerelle accepte un
    /// point choisi (#19557) — sans elle, les réglages restent la seule issue.
    private var deniedState: some View {
        let offersMap = center.servesFixedPoint
        return MeeshyStateBlock(
            kind: .denied,
            title: ShareMyLocationCopy.deniedTitle,
            message: offersMap ? ShareMyLocationCopy.deniedMessageOrMap : ShareMyLocationCopy.deniedMessage,
            primary: MeeshyStateBlockAction(title: ShareMyLocationCopy.openSettings, systemImage: "gearshape") {
                guard let url = URL(string: UIApplication.openSettingsURLString) else { return }
                openURL(url)
            },
            secondary: offersMap
                ? MeeshyStateBlockAction(title: ShareMyLocationCopy.chooseOnMap, systemImage: "map") {
                    choosingPoint = true
                    chosen.subtract(ShareMyLocationTargets.split(chosenPeople).conversation)
                }
                : nil,
            art: .none,
            systemImage: "location.slash"
        )
        .accessibilityIdentifier("sharedLocation.share.denied")
    }

    // MARK: - En-tête

    private var header: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshySectionHeader(title: ShareMyLocationCopy.title, level: 1) {
                EmptyView()
            } accessory: {
                LocationTravelPill(me: me, places: places)
            }
            if let only = single {
                HStack(spacing: MeeshySpacing.sm) {
                    Text(ShareMyLocationCopy.with).foregroundStyle(theme.textSecondary)
                    MeeshyPersonRow(title: only.name, size: .inline, showsDivider: false,
                                    avatar: { ShareMyLocationRecipientAvatar(recipient: only, side: 26) },
                                    trailing: { circleBadge(only.circle) })
                }
            }
        }
    }

    @ViewBuilder
    private func circleBadge(_ circle: RelationLevel?) -> some View {
        if let circle {
            MeeshyBadge(.label(CircleLevelNames.title(of: circle)), leading: .systemImage(PersonLocationCard.circleSymbol(circle)),
                        surface: .outline, tint: LocationMapTint.color(for: circle), size: .s28)
        }
    }

    // MARK: - La barre d'action

    private var actionBar: some View {
        ShareMyLocationActionBar(
            duration: duration,
            opensUntilStopped: opensUntilStopped,
            summary: ShareMyLocationCopy.summary(ShareMyLocationSettingsSummary.parts(
                precision: precision, notify: notify, battery: battery, offersOptions: offersOptions)),
            shareTitle: ShareMyLocationCopy.send(count: single == nil ? chosen.count : 0),
            isPending: center.isBusy,
            disabledReason: shareDisabledReason,
            arrival: offersArrival ? ShareMyLocationArrivalChip.chip(destination: destination) : nil,
            onDuration: {
                chosenTerm = $0
                destination = nil
            },
            onSettings: { showsSettings = true },
            onShare: {
                if choosingPoint { sharePoint() } else { Task { await share() } }
            },
            onArrival: {
                if destination == nil { choosingDestination = true } else { destination = nil }
            }
        )
    }

    /// Le terme choisi tant que la règle l'autorise : un « jusqu'à ce que j'arrête » que la sélection ne permet plus
    /// (une personne non-Sang ajoutée) redevient 1 heure.
    private var duration: SharedLocationShareTerm {
        ShareMyLocationArrivalChip.term(ShareMyLocationTermRule.effective(chosenTerm, opens: opensUntilStopped),
                                        destination: offersArrival ? destination : nil)
    }

    private var offersArrival: Bool {
        ShareMyLocationArrivalChip.isOffered(served: center.servesArrival, choosingPoint: choosingPoint)
    }

    private var opensUntilStopped: Bool {
        ShareMyLocationTermRule.opensUntilStopped(served: center.servesUntilStopped,
                                                  circles: chosenPeople.map(\.circle))
    }

    /// Les deux interrupteurs (K06) n'existent que tant que la passerelle n'a pas dit qu'elle ne les sert pas.
    private var offersOptions: Bool { center.servesShareOptions != false }

    // MARK: - Partager, arrêter

    private var shareDisabledReason: String? {
        if chosen.isEmpty { return ShareMyLocationCopy.chooseLabel }
        if choosingPoint, chosenPoint == nil { return ShareMyLocationCopy.pointLabel }
        return nil
    }

    private var chosenPoint: SharedLocationFix? {
        guard let pointViewport else { return nil }
        return ShareMyLocationPoint.fix(at: pointViewport)
    }

    private var activeShare: SharedLocationRoster.Entry? {
        guard let only = single else { return nil }
        return center.entry(for: only.userId)
    }

    private func activeSection(_ entry: SharedLocationRoster.Entry) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.lg) {
            MeeshyNote(ShareLocationWording.sharing(name: chosenNames.first ?? "", precision: entry.precision, until: entry.until),
                       form: .band, kind: .ok, lead: .pulse)
            MeeshyButton(ShareLocationWording.stop, systemImage: "location.slash", kind: .danger, width: .fill,
                         isDestructive: true, isPending: center.isBusy, action: { Task { await stop() } })
                .accessibilityLabel(ShareLocationWording.stopAccessibility(name: chosenNames.first ?? ""))
        }
    }

    private var chosenNames: [String] {
        chosenPeople.map(\.name)
    }

    private func meet(_ found: [ShareMyLocationRecipient]) {
        let known = Set(met.map(\.userId))
        met += found.filter { !known.contains($0.userId) }
    }

    private var asksToReplacePoint: Binding<Bool> {
        Binding(get: { askedReplacement != nil }, set: { shown in if !shown { askedReplacement = nil } })
    }

    private func share(replacing asked: SharedLocationPointReplacement? = nil) async {
        let previousJourney = journeys.current
        beginJourney()
        let reach = ShareMyLocationTargets.split(chosenPeople)
        let offers = center.servesShareOptions != false
        var sent: [String] = []
        for target in reach.map {
            if let problem = await center.share(with: target, precision: precision, term: duration,
                                                notify: offers && notify, battery: offers ? battery : nil,
                                                replacing: asked) {
                restoreJourney(previousJourney)
                recentStore.record(sent)
                guard problem != .locationDenied else {
                    denial = ShareMyLocationDenial(isDenied: true)
                    return
                }
                if let question = problem.pointReplacement {
                    askedReplacement = question
                    return
                }
                FeedbackToastManager.shared.showError(ShareLocationWording.problem(problem))
                return
            }
            sent.append(target)
        }
        recentStore.record(sent)
        postLiveCards(to: sent, conversationOnly: reach.conversation)
        if offers, notify || battery, center.servesShareOptions == false {
            FeedbackToastManager.shared.showNotice(ShareMyLocationCopy.optionsUnavailable)
        } else {
            HapticFeedback.success()
        }
        dismiss()
    }

    /// « Aussi dans nos conversations » (#24832) : chaque personne atteinte reçoit la carte en direct chez nous, après
    /// la fermeture de la feuille — l'envoi n'attend pas l'ouverture des conversations. Une personne de la plateforme,
    /// que la carte n'atteint pas, la reçoit toujours : c'est son seul chemin (#25032).
    private func postLiveCards(to reached: [String], conversationOnly: [String]) {
        let decision = LiveLocationAlsoInConversations.decision(reached: reached, term: duration,
                                                                isOn: alsoInConversations, isFixedPoint: false,
                                                                conversationOnly: conversationOnly)
        guard case .send(let plan) = decision else { return }
        Task { @MainActor in await LiveLocationAlsoInConversations.run(plan) }
    }

    /// La feuille montre le trajet en cours, et « Partager » le pose tel qu'elle le montre AVANT le premier envoi : sa
    /// position part avec l'arrivée. Retirer la destination puis partager clôt le trajet pour tout le partage.
    private func beginJourney() {
        if offersArrival, let destination {
            journeys.begin(destination)
        } else {
            journeys.end()
        }
    }

    /// Un partage refusé ne laisse aucun trajet que personne n'a obtenu : celui d'avant revient, s'il reste un partage.
    private func restoreJourney(_ previous: SharedLocationJourney?) {
        if let previous, center.roster.hasRecipients { journeys.begin(previous) } else { journeys.end() }
    }

    /// Le point se partage d'un geste, en mise à jour optimiste : la feuille se ferme aussitôt, et un refus revient en
    /// message. Aucun relevé n'est demandé à l'appareil.
    private func sharePoint() {
        guard let point = chosenPoint else { return }
        let targets = ShareMyLocationTargets.split(chosenPeople).map
        let offers = center.servesShareOptions != false
        let options = (notify: offers && notify, battery: offers ? battery : nil)
        let sharing = self.center
        let memory = self.recentStore
        let precision = self.precision
        let duration = self.duration
        journeys.end()
        HapticFeedback.success()
        dismiss()
        Task { @MainActor in
            for userId in targets {
                guard let problem = await sharing.sharePoint(point, with: userId, precision: precision, term: duration,
                                                             notify: options.notify, battery: options.battery) else {
                    memory.record([userId])
                    continue
                }
                FeedbackToastManager.shared.showError(ShareLocationWording.problem(problem))
                return
            }
        }
    }

    private func stop() async {
        guard let only = recipients.first else { return }
        await stop(with: only.userId)
    }

    private func stop(with userId: String) async {
        let outcome = await center.stopSharing(with: userId)
        if outcome == nil || outcome == .withdrawalPending { LiveLocationPeopleLinks.shared.stop(for: userId) }
        switch outcome {
        case nil:
            HapticFeedback.success()
        case .withdrawalPending:
            FeedbackToastManager.shared.showNotice(ShareLocationWording.problem(.withdrawalPending))
        case let problem?:
            FeedbackToastManager.shared.showError(ShareLocationWording.problem(problem))
        }
    }
}

/// **Les réglages du partage** (#24829) : la précision sur son échelle à trois crans et ce que la personne verra, puis
/// « Prévenir » et « Partager aussi ma batterie » quand la passerelle les sert. Ouverts depuis la capsule de la barre.
struct ShareMyLocationSettingsSheet: View {
    @Binding var precision: SharedLocationPrecision
    @Binding var notify: Bool
    @Binding var battery: Bool
    @Binding var alsoInConversations: Bool
    let chosenNames: [String]
    let offersOptions: Bool

    @State private var openNoteID: String?
    @Environment(\.locale) private var locale
    @Environment(\.dismiss) private var dismiss

    private static let precisions: [SharedLocationPrecision] = [.city, .neighborhood, .exact]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                MeeshySectionHeader(title: ShareMyLocationCopy.settingsTitle, level: 1) {
                    EmptyView()
                } accessory: {
                    EmptyView()
                }
                precisionSection
                if offersOptions { optionsSection }
                conversationsSection
            }
            .padding(MeeshySpacing.xl)
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
    }

    private var precisionSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            MeeshyInfoNoted(note: ShareMyLocationNotes.visibility(names: chosenNames, precision: precision, locale: locale),
                            openNoteID: $openNoteID) {
                MeeshySectionHeader(title: ShareMyLocationCopy.precisionTitle)
            }
            MeeshyStepper(
                value: Self.precisions.firstIndex(of: precision) ?? 0,
                range: 0...(Self.precisions.count - 1),
                label: ShareMyLocationCopy.precisionTitle,
                spokenValue: ShareLocationWording.precision(precision),
                kind: .track,
                stops: [
                    MeeshyStepperStop(id: "city", title: ShareMyLocationCopy.city, markSize: 52),
                    MeeshyStepperStop(id: "neighborhood", title: ShareMyLocationCopy.neighborhood, markSize: 36),
                    MeeshyStepperStop(id: "exact", title: ShareMyLocationCopy.exact, markSize: 12),
                ],
                tint: MeeshyColors.brandPrimary,
                onChange: { index in
                    guard Self.precisions.indices.contains(index) else { return }
                    precision = Self.precisions[index]
                }
            )
            if let name = chosenNames.first, chosenNames.count == 1 {
                MeeshyInfoNoted(note: ShareLocationWording.explainNote, openNoteID: $openNoteID) {
                    MeeshyNote(ShareLocationWording.explain(name: name), lead: MeeshyNoteLead.none)
                }
            }
        }
    }

    private var optionsSection: some View {
        MeeshyGroupCard(surface: .glass, layout: .group) {
            ShareMyLocationNotedToggle(note: ShareMyLocationNotes.notify(count: chosenNames.count), openNoteID: $openNoteID) {
                MeeshyToggleRow(ShareMyLocationCopy.notify(names: chosenNames), systemImage: "bell",
                                accessory: .toggle(isOn: notify), action: { notify.toggle() })
                    .accessibilityIdentifier("sharedLocation.share.notify")
            }
            ShareMyLocationNotedToggle(note: ShareMyLocationNotes.battery, openNoteID: $openNoteID) {
                MeeshyToggleRow(ShareMyLocationCopy.battery, systemImage: "battery.50", accessory: .toggle(isOn: battery),
                                showsDivider: true, action: { battery.toggle() })
                    .accessibilityIdentifier("sharedLocation.share.battery")
            }
        }
    }
}

extension ShareMyLocationSettingsSheet {
    /// Toujours offerte : elle ne dépend pas de ce que la passerelle sert au partage avec des personnes (#24832).
    var conversationsSection: some View {
        MeeshyGroupCard(surface: .glass, layout: .group) {
            ShareMyLocationNotedToggle(note: LiveLocationAlsoInConversationsCopy.note, openNoteID: $openNoteID) {
                MeeshyToggleRow(LiveLocationAlsoInConversationsCopy.title, systemImage: "bubble.left.and.bubble.right",
                                accessory: .toggle(isOn: alsoInConversations), action: { alsoInConversations.toggle() })
                    .accessibilityIdentifier("sharedLocation.share.alsoInConversations")
            }
        }
    }
}

/// Une option du partage et son (i) au bout de la ligne (#24855) : la ligne se touche tout entière, le (i) reste un
/// bouton à côté d'elle — jamais dedans —, et la note se déplie sous la ligne.
struct ShareMyLocationNotedToggle<Row: View>: View {
    let note: MeeshyInfoNote
    @Binding var openNoteID: String?
    @ViewBuilder let row: () -> Row
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    var body: some View {
        let isExpanded = openNoteID == note.id
        VStack(alignment: .leading, spacing: 0) {
            HStack(spacing: 0) {
                row()
                MeeshyInfoNoteButton(note: note, isExpanded: isExpanded) {
                    let reduce = MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
                    meeshyWithAnimation(MeeshyAnimation.springFast, reduceMotion: reduce) {
                        openNoteID = MeeshyInfoNote.toggled(open: openNoteID, tapped: note.id)
                    }
                }
                .padding(.trailing, MeeshySpacing.xs)
            }
            if isExpanded {
                MeeshyNote(note.text)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .padding(.bottom, MeeshySpacing.sm)
                    .accessibilityHidden(true)
                    .transition(.opacity)
            }
        }
        .dismissOnEscape {
            openNoteID = MeeshyInfoNote.closed(open: openNoteID, closing: note.id)
        }
    }
}

/// Les explications des réglages du partage, derrière leur (i) (#24855). Le nom accessible du (i) est la QUESTION :
/// trois (i) sur la feuille se distinguent à l'oreille.
enum ShareMyLocationNotes {
    static func visibility(names: [String], precision: SharedLocationPrecision, locale: Locale) -> MeeshyInfoNote {
        MeeshyInfoNote(
            question: String(localized: "locationMap.share.precision.question", defaultValue: "Que verra-t-on de ma position ?", bundle: .main),
            text: ShareMyLocationCopy.visibleWithin(names: names, meters: LocationMapRules.visibleRadiusMeters(for: precision), locale: locale)
        )
    }

    static func notify(count: Int) -> MeeshyInfoNote {
        MeeshyInfoNote(
            question: String(localized: "locationMap.share.notify.question", defaultValue: "Comment sont-ils prévenus ?", bundle: .main),
            text: ShareMyLocationCopy.notifyDetail(count: count)
        )
    }

    static var battery: MeeshyInfoNote {
        MeeshyInfoNote(
            question: String(localized: "locationMap.share.battery.question", defaultValue: "Combien de temps ma batterie est-elle partagée ?",
                             bundle: .main),
            text: ShareMyLocationCopy.batteryDetail
        )
    }
}

/// L'avatar d'une personne à qui je partage, à la teinte de son profil : le seul site d'avatar de la feuille.
struct ShareMyLocationRecipientAvatar: View {
    let recipient: ShareMyLocationRecipient
    let side: CGFloat

    var body: some View {
        LivePresence { MeeshyAvatar(name: recipient.name, context: .custom(side), accentColor: ShareRecipientDetails.accentHex(of: recipient),
                     avatarURL: recipient.avatarURL,
                     presenceState: PresenceManager.shared.knownPresenceState(for: recipient.userId),
                     ring: KnownPeopleCache.shared.ring(for: recipient.userId),
                     circleUserId: recipient.userId) }
    }
}

/// Les mots de « Partager ma position » (sept langues dans `Localizable.xcstrings`).
enum ShareMyLocationCopy {
    static var searchLabel: String { String(localized: "locationMap.share.search", defaultValue: "Chercher une personne", bundle: .main) }
    static var searchPrompt: String { String(localized: "locationMap.share.search.prompt", defaultValue: "Nom ou identifiant", bundle: .main) }
    static var searchNone: String { String(localized: "locationMap.share.search.none", defaultValue: "Personne ne correspond.", bundle: .main) }
    static var railLabel: String { String(localized: "locationMap.share.rail.label", defaultValue: "Trier les personnes", bundle: .main) }
    static var rowChosen: String { String(localized: "locationMap.share.row.chosen", defaultValue: "Choisi", bundle: .main) }

    static func sectionTitle(_ section: ShareRecipientSection) -> String {
        switch section {
        case .recents: return String(localized: "locationMap.share.section.recents", defaultValue: "Récents", bundle: .main)
        case .blood: return String(localized: "locationMap.share.section.blood", defaultValue: "Sang", bundle: .main)
        case .close: return String(localized: "locationMap.share.section.close", defaultValue: "Proches", bundle: .main)
        case .friend: return String(localized: "locationMap.share.section.friend", defaultValue: "Amis", bundle: .main)
        case .acquaintance: return String(localized: "locationMap.share.section.acquaintance", defaultValue: "Connaissances", bundle: .main)
        }
    }

    static var title: String { String(localized: "sharedLocation.share.action", defaultValue: "Partager ma position", bundle: .main) }
    static var with: String { String(localized: "locationMap.share.with", defaultValue: "avec", bundle: .main) }
    static var replacePointTitle: String {
        String(localized: "locationMap.share.replacePoint.title", defaultValue: "Montrer ta position réelle ?", bundle: .main)
    }
    static var replacePointMessage: String {
        String(localized: "locationMap.share.replacePoint.message",
               defaultValue: "Ton partage montre un point choisi sur la carte. Tous ceux qui le voient verront ta position réelle à la place.",
               bundle: .main)
    }

    /// Nomme ceux qui passeront du point à la position réelle (#20127) : trois noms au plus, puis « et N autres ».
    static func replacePointMessage(_ audience: (named: [String], others: Int)) -> String {
        let people = audience.named + (audience.others > 0 ? [replacePointOthers(audience.others)] : [])
        guard !people.isEmpty else { return replacePointMessage }
        let format = String(localized: "locationMap.share.replacePoint.messageNamed",
                            defaultValue: "Ton partage montre un point choisi sur la carte. Ta position réelle le remplacera chez %@.",
                            bundle: .main)
        return String(format: format, ListFormatter.localizedString(byJoining: people))
    }

    static func replacePointOthers(_ count: Int) -> String {
        String.localizedStringWithFormat(String(localized: "locationMap.share.replacePoint.others", bundle: .main), count)
    }
    static var replacePointConfirm: String {
        String(localized: "locationMap.share.replacePoint.confirm", defaultValue: "Montrer ma position réelle", bundle: .main)
    }
    static var replacePointKeep: String {
        String(localized: "locationMap.share.replacePoint.keep", defaultValue: "Garder le point choisi", bundle: .main)
    }
    static var chooseLabel: String { String(localized: "locationMap.share.choose", defaultValue: "Avec qui", bundle: .main) }
    static var hourUnit: String { String(localized: "locationMap.share.hour", defaultValue: "heure", bundle: .main) }
    static var hoursUnit: String { String(localized: "locationMap.share.hours", defaultValue: "heures", bundle: .main) }
    static var untilStopped: String { String(localized: "locationMap.share.untilStopped", defaultValue: "Jusqu'à ce que j'arrête", bundle: .main) }
    static var bloodOnly: String { String(localized: "locationMap.share.bloodOnly", defaultValue: "Sang seulement", bundle: .main) }
    static var deniedTitle: String {
        String(localized: "locationMap.share.denied.title", defaultValue: "Meeshy n'a pas accès à ta position", bundle: .main)
    }
    static var deniedMessage: String {
        String(localized: "locationMap.share.denied.message", defaultValue: "Tu peux l'autoriser dans les réglages de ton téléphone.", bundle: .main)
    }
    static var deniedMessageOrMap: String {
        String(localized: "locationMap.share.denied.messageOrMap",
               defaultValue: "Tu peux l'autoriser dans les réglages de ton téléphone, ou choisir un lieu à la main.", bundle: .main)
    }
    static var chooseOnMap: String {
        String(localized: "locationMap.share.denied.chooseOnMap", defaultValue: "Choisir sur la carte", bundle: .main)
    }
    static var pointLabel: String {
        String(localized: "locationMap.share.point.label", defaultValue: "Le lieu que tu partages", bundle: .main)
    }
    static var pointHint: String {
        String(localized: "locationMap.share.point.hint", defaultValue: "Fais glisser la carte pour placer l'épingle.", bundle: .main)
    }
    static var pointNote: String {
        String(localized: "locationMap.share.point.note", defaultValue: "C'est ce lieu qui sera partagé, pas ta position.", bundle: .main)
    }
    static func pointMove(_ direction: ShareMyLocationPoint.Direction) -> String {
        switch direction {
        case .north: return String(localized: "locationMap.share.point.north", defaultValue: "Vers le nord", bundle: .main)
        case .south: return String(localized: "locationMap.share.point.south", defaultValue: "Vers le sud", bundle: .main)
        case .east: return String(localized: "locationMap.share.point.east", defaultValue: "Vers l'est", bundle: .main)
        case .west: return String(localized: "locationMap.share.point.west", defaultValue: "Vers l'ouest", bundle: .main)
        }
    }
    static var openSettings: String {
        String(localized: "locationMap.share.denied.settings", defaultValue: "Ouvrir les réglages", bundle: .main)
    }
    static var precisionTitle: String { String(localized: "locationMap.share.precision", defaultValue: "Précision", bundle: .main) }
    static var city: String { String(localized: "locationMap.share.city", defaultValue: "Ville", bundle: .main) }
    static var neighborhood: String { String(localized: "locationMap.share.neighborhood", defaultValue: "Quartier", bundle: .main) }
    static var exact: String { String(localized: "locationMap.share.exact", defaultValue: "Exact", bundle: .main) }
    static var footnote: String {
        String(localized: "locationMap.share.footnote", defaultValue: "Arrête quand tu veux. Ta dernière position reste 7 jours sur leur carte.", bundle: .main)
    }

    static var settingsTitle: String {
        String(localized: "locationMap.share.settings", defaultValue: "Réglages du partage", bundle: .main)
    }

    /// La capsule de la barre (#24829) : « Quartier · Prévenus · Batterie ».
    static func summary(_ parts: [ShareMyLocationSettingsSummary.Part]) -> String {
        parts.map { part in
            switch part {
            case .precision(let precision): return LocationMapCopy.precisionWord(precision)
            case .notify: return String(localized: "locationMap.share.summary.notify", defaultValue: "Prévenus", bundle: .main)
            case .battery: return String(localized: "locationMap.share.summary.battery", defaultValue: "Batterie", bundle: .main)
            }
        }
        .joined(separator: " · ")
    }

    /// « Partager », et le nombre de personnes cochées quand la feuille en liste plusieurs.
    static func send(count: Int) -> String {
        guard count > 0 else { return String(localized: "locationMap.share.send", defaultValue: "Partager", bundle: .main) }
        return String(format: String(localized: "locationMap.share.sendCount", defaultValue: "Partager · %lld", bundle: .main), count)
    }

    static var battery: String {
        String(localized: "locationMap.share.battery", defaultValue: "Partager aussi ma batterie", bundle: .main)
    }
    static var batteryDetail: String {
        String(localized: "locationMap.share.battery.detail", defaultValue: "Ton niveau de batterie part avec ta position et s'arrête avec le partage.", bundle: .main)
    }
    static var optionsUnavailable: String {
        String(localized: "locationMap.share.optionsUnavailable",
               defaultValue: "Ta position est partagée, mais personne n'a été prévenu et ta batterie reste privée.", bundle: .main)
    }

    static func notify(names: [String]) -> String {
        guard names.count == 1, let name = names.first else {
            return String(localized: "locationMap.share.notify.many", defaultValue: "Les prévenir", bundle: .main)
        }
        return String(format: String(localized: "locationMap.share.notify", defaultValue: "Prévenir %@", bundle: .main), name)
    }

    static func notifyDetail(count: Int) -> String {
        guard count == 1 else {
            return String(localized: "locationMap.share.notify.detail.many",
                          defaultValue: "Chacun reçoit une notification au début du partage, pas à chaque déplacement.", bundle: .main)
        }
        return String(localized: "locationMap.share.notify.detail",
                      defaultValue: "Il reçoit une notification au début du partage, pas à chaque déplacement.", bundle: .main)
    }

    static func shareFor(_ term: SharedLocationShareTerm) -> String {
        switch term {
        case .bounded(.oneHour): return String(localized: "locationMap.share.forOneHour", defaultValue: "Partager pendant 1 heure", bundle: .main)
        case .bounded(.eightHours): return String(localized: "locationMap.share.forEightHours", defaultValue: "Partager pendant 8 heures", bundle: .main)
        case .untilStopped:
            return String(localized: "locationMap.share.forUntilStopped", defaultValue: "Partager jusqu'à ce que j'arrête", bundle: .main)
        }
    }

    static func visibleWithin(names: [String], meters: Double, locale: Locale) -> String {
        let radius = LocationMapCopy.distance(meters, locale: locale)
        guard names.count == 1, let name = names.first else {
            return String(format: String(localized: "locationMap.share.visibleWithin.many", defaultValue: "On te verra dans un rayon d'environ %@", bundle: .main), radius)
        }
        return String(format: String(localized: "locationMap.share.visibleWithin", defaultValue: "%1$@ te verra dans un rayon d'environ %2$@", bundle: .main), name, radius)
    }
}

/// « Jusqu'à ce que j'arrête » (#19616), en valeurs : la tuile s'ouvre quand la passerelle l'annonce et que CHAQUE
/// personne choisie est Sang (un cercle inconnu ne l'ouvre pas) ; la passerelle rejuge le cercle à l'envoi.
enum ShareMyLocationTermRule {
    static let untilStoppedID = "untilStopped"

    static func opensUntilStopped(served: Bool, circles: [RelationLevel?]) -> Bool {
        served && !circles.isEmpty && circles.allSatisfy { $0 == .blood }
    }

    static func effective(_ chosen: SharedLocationShareTerm, opens: Bool) -> SharedLocationShareTerm {
        chosen == .untilStopped && !opens ? .bounded(.oneHour) : chosen
    }

    static func id(of term: SharedLocationShareTerm) -> String {
        switch term {
        case .bounded(let duration): return String(duration.rawValue)
        case .untilStopped: return untilStoppedID
        }
    }

    static func term(id: String) -> SharedLocationShareTerm? {
        guard id != untilStoppedID else { return .untilStopped }
        return Int(id).flatMap(SharedLocationShareDuration.init(rawValue:)).map { .bounded($0) }
    }
}

/// Le point choisi à la main (#19558), en valeurs : l'épingle désigne le centre de la carte, et VoiceOver la déplace d'un
/// quart de carte par geste.
enum ShareMyLocationPoint {
    enum Direction: CaseIterable {
        case north, south, east, west
    }

    /// Le point que l'épingle désigne : le centre de la carte, sans précision d'appareil (personne ne l'a mesuré).
    static func fix(at viewport: LocationMapViewport) -> SharedLocationFix? {
        SharedLocationFix(latitude: viewport.centerLatitude, longitude: viewport.centerLongitude)
    }

    /// La carte décalée d'un quart de son étendue : l'épingle, au centre, désigne le lieu voisin.
    static func moved(_ viewport: LocationMapViewport, _ direction: Direction) -> LocationMapRegion {
        let (dLat, dLon): (Double, Double) = switch direction {
        case .north: (viewport.latitudeDelta / 4, 0)
        case .south: (-viewport.latitudeDelta / 4, 0)
        case .east: (0, viewport.longitudeDelta / 4)
        case .west: (0, -viewport.longitudeDelta / 4)
        }
        let longitude = viewport.centerLongitude + dLon
        return LocationMapRegion(
            centerLatitude: min(max(viewport.centerLatitude + dLat, -85), 85),
            centerLongitude: longitude > 180 ? longitude - 360 : (longitude < -180 ? longitude + 360 : longitude),
            latitudeDelta: viewport.latitudeDelta,
            longitudeDelta: viewport.longitudeDelta
        )
    }
}

/// La carte du point choisi (planche `Carte-Partage`) : le fond nu, le flou de la précision choisie, et MON épingle K36
/// au centre — on fait glisser la carte sous elle. Rien ne demande où est l'appareil.
struct ShareMyLocationPointCard: View {
    let precision: SharedLocationPrecision
    @Binding var viewport: LocationMapViewport?
    @State private var focus: LocationMapFocus?

    private static let height: CGFloat = 220

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            ZStack {
                LocationMapCanvas(focus: focus, onViewport: { viewport = $0 })
                if let viewport {
                    MeeshyBlurDisc(radius: min(viewport.points(forMeters: LocationMapRules.visibleRadiusMeters(for: precision)), 2_000))
                        .allowsHitTesting(false)
                }
                MeeshyMapPin(label: ShareMyLocationCopy.pointLabel, kind: .own) {
                    MeeshyMapPinOwnContent()
                }
                .allowsHitTesting(false)
            }
            .frame(height: Self.height)
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(ShareMyLocationCopy.pointLabel)
            .accessibilityHint(ShareMyLocationCopy.pointHint)
            .accessibilityActions {
                ForEach(ShareMyLocationPoint.Direction.allCases, id: \.self) { direction in
                    Button(ShareMyLocationCopy.pointMove(direction)) { move(direction) }
                }
            }
            .accessibilityIdentifier("sharedLocation.share.point")
            MeeshyNote(ShareMyLocationCopy.pointNote, lead: .systemImage(MeeshySymbol.pin))
        }
    }

    private func move(_ direction: ShareMyLocationPoint.Direction) {
        guard let viewport else { return }
        focus = LocationMapFocus(region: ShareMyLocationPoint.moved(viewport, direction), token: (focus?.token ?? 0) + 1)
    }
}

/// Le refus de position se lève au RETOUR dans l'app, jamais à un simple passage par `.active` : la fermeture de
/// l'alerte d'autorisation, du Centre de contrôle ou des notifications y repasse aussi, sans que rien n'ait changé.
nonisolated struct ShareMyLocationDenial: Equatable {
    var isDenied = false
    var leftApp = false

    func next(_ phase: ScenePhase) -> ShareMyLocationDenial {
        switch phase {
        case .background:
            return ShareMyLocationDenial(isDenied: isDenied, leftApp: isDenied)
        case .active where leftApp:
            return ShareMyLocationDenial()
        default:
            return self
        }
    }
}
