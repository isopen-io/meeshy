import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que la fiche sait faire : l'hôte fournit chaque geste. Un geste absent retire son action.
struct UnifiedMapCardHandlers {
    var onCall: (() -> Void)?
    var onWrite: (() -> Void)?
    var onOverflow: (UnifiedMapCardOverflow) -> Void
    /// « Voir la distance : autoriser ma position » (vue E3).
    var onAuthorizeLocation: () -> Void
    /// Toucher l'avatar de la fiche quand son contour annonce une story.
    var onViewStory: (() -> Void)?
    /// VoiceOver : monter ou descendre passe à la personne voisine.
    var onStep: (UnifiedMapRail.Direction) -> Void
}

/// LA FICHE D'UNE PERSONNE, DANS LA RANGÉE (#21325, vues A2 à A4 ; épurée par #24045, demi-hauteur par #24114) :
/// DEUX rangées. En haut, qui (l'avatar complet, qui porte le cercle), son nom et sa batterie servie, puis l'âge de sa
/// position suivi de ce que le lien montre (temps restant, déplacement, écoute — seulement servis). En bas, les
/// boutons : l'itinéraire libellé par la distance, puis Appeler, Écrire, Talkie, Bring ; le reste derrière ⋯. Ce qui
/// est fermé est absent. L'heure qui passe se relit toutes les quinze secondes, sans réseau. Dense (#24074) : avatar
/// de 40 pt, disques de 36 pt, cibles de 44 pt.
struct UnifiedMapPersonCard: View, Equatable {
    let model: UnifiedMapPersonCardModel
    let face: UnifiedMapPersonFace
    /// Le talkie de la rangée : un seul pour toutes les fiches.
    let talkie: TalkieSender
    let handlers: UnifiedMapCardHandlers
    /// Ce qui ouvre l'itinéraire dans l'app de navigation choisie.
    let directions: any DirectionsLauncherProviding

    @StateObject private var bring: ProfileBringViewModel
    @State private var talkieHeldAt: Date?
    @State private var talkieNote: AnchoredOutcomeNote?
    @State private var directionsApps: [DirectionsApp] = []
    @Environment(\.locale) private var locale

    static let avatarSize: CGFloat = UnifiedMapSizing.cardAvatar
    private var theme: ThemeManager { ThemeManager.shared }
    private var tint: Color { LocationMapTint.color(for: model.circle) }

    init(model: UnifiedMapPersonCardModel, face: UnifiedMapPersonFace, talkie: TalkieSender,
         handlers: UnifiedMapCardHandlers, directions: (any DirectionsLauncherProviding)? = nil) {
        self.model = model
        self.face = face
        self.talkie = talkie
        self.handlers = handlers
        self.directions = directions ?? DirectionsLauncher.shared
        _bring = StateObject(wrappedValue: ProfileBringViewModel(userId: model.id))
    }

    static func == (lhs: UnifiedMapPersonCard, rhs: UnifiedMapPersonCard) -> Bool {
        lhs.model == rhs.model && lhs.face == rhs.face
    }

    var body: some View {
        TimelineView(.periodic(from: .now, by: 15)) { context in
            VStack(alignment: .leading, spacing: UnifiedMapSizing.cardSpacing) {
                header(now: context.date)
                buttonsRow
            }
        }
        .task(id: model.actions.contains(.bring)) {
            guard model.actions.contains(.bring) else { return }
            await bring.load()
        }
        .modifier(DirectionsChooser(apps: $directionsApps) { app in
            directions.launch(app, to: model.destination)
        })
        .accessibilityIdentifier("unifiedMap.card.\(model.id)")
    }

    // MARK: - Qui, où, depuis quand

    private func header(now: Date) -> some View {
        HStack(alignment: .center, spacing: MeeshySpacing.md) {
            UnifiedMapPersonAvatar(userId: model.id, face: face, size: Self.avatarSize, showsLife: true,
                                   onViewStory: handlers.onViewStory)
            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                HStack(spacing: MeeshySpacing.sm) {
                    Text(verbatim: model.name)
                        .font(.headline)
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(1)
                    if let battery = model.shownBattery(now: now) {
                        batteryMark(battery)
                    }
                }
                whereAndWhenLine(now: now)
                vitalsLine(now: now)
            }
            .frame(maxWidth: .infinity, alignment: .leading)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(UnifiedMapPeopleCopy.spoken(model, now: now, locale: locale))
            .accessibilityHint(UnifiedMapPeopleCopy.cardHint)
            .accessibilityAdjustableAction { direction in
                handlers.onStep(direction == .increment ? .next : .previous)
            }
            .accessibilityActions { spokenActions }
            if model.hasMore {
                overflowMenu
            }
        }
    }

    /// La batterie SERVIE, juste après le nom : son glyphe et « 34 % ». Le lecteur d'écran la dit dans la phrase de
    /// la fiche.
    private func batteryMark(_ battery: BatteryReaderState) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            Image(systemName: BatteryAnnouncementWording.iconName(for: battery))
            Text(verbatim: UnifiedMapPeopleCopy.battery(battery, locale: locale))
        }
        .font(.caption.weight(.semibold))
        .foregroundStyle(theme.textSecondary)
        .fixedSize()
    }

    /// Une seule app de navigation ouvre aussitôt ; plusieurs se choisissent.
    private func startDirections() {
        switch directions.offer() {
        case .open(let app): directions.launch(app, to: model.destination)
        case .choose(let apps): directionsApps = apps
        }
    }

    /// Une action personnalisée par action de la fiche (#22642) : Appeler et Écrire, puis ce que ⋯ porte. Talkie se
    /// tient et Bring se confirme : ils restent des boutons.
    @ViewBuilder
    private var spokenActions: some View {
        if model.actions.contains(.call) || model.moreActions.contains(.call), let onCall = handlers.onCall {
            Button(LocationMapCopy.call, action: onCall)
        }
        if model.actions.contains(.write) || model.moreActions.contains(.write), let onWrite = handlers.onWrite {
            Button(LocationMapCopy.write, action: onWrite)
        }
        if model.directionsBehindMore {
            Button(LocationMapCopy.directions, action: startDirections)
        }
        ForEach(model.overflow, id: \.self) { item in
            Button(Self.title(of: item, hasAsked: model.hasAskedExtend)) { handlers.onOverflow(item) }
        }
    }

    // MARK: - Ce que le lien montre, après la date du relevé

    /// « Bastille · il y a 11 min », puis le sablier du temps restant, le déplacement et l'écoute, en petits signes
    /// sur la même ligne (#24114). Le lecteur d'écran les lit dans la phrase de la fiche.
    @ViewBuilder
    private func whereAndWhenLine(now: Date) -> some View {
        let line = UnifiedMapPeopleCopy.whereAndWhen(model, now: now)
        let signals = model.lineSignals(now: now)
        if line != nil || !signals.isEmpty {
            HStack(spacing: MeeshySpacing.sm) {
                if let line {
                    Text(verbatim: line)
                        .lineLimit(1)
                        .layoutPriority(1)
                }
                ForEach(Array(signals.enumerated()), id: \.offset) { _, signal in
                    lineSignal(signal)
                }
            }
            .font(.footnote)
            .foregroundStyle(theme.textSecondary)
        }
    }

    @ViewBuilder
    private func lineSignal(_ signal: UnifiedMapCardLineSignal) -> some View {
        switch signal {
        case .remaining(let window):
            Label(LocationMapCopy.remaining(window), systemImage: "hourglass")
                .labelStyle(UnifiedMapInlineSignalStyle())
                .foregroundStyle(tint)
        case .arrival(let arrival):
            Label(LocationMapCopy.arrivalShort(arrival), systemImage: "flag.checkered")
                .labelStyle(UnifiedMapInlineSignalStyle())
                .foregroundStyle(tint)
        case .motion(let motion):
            if let symbol = LocationMotionGlyph.symbol(for: motion) {
                Image(systemName: symbol).foregroundStyle(tint)
            }
        case .listening(let listening):
            Image(systemName: listening.glyph).foregroundStyle(tint)
        }
    }

    // MARK: - Ce qu'elle vit (#25267)

    /// Le malaise en tête et en couleur d'alerte, puis la disponibilité pour un appel, les pas du jour et la dernière
    /// présence : chacun son glyphe et une valeur courte, seulement servis. VoiceOver les dit dans la phrase de la fiche.
    @ViewBuilder
    private func vitalsLine(now: Date) -> some View {
        let vitals = model.vitalSigns(now: now)
        if !vitals.isEmpty {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(Array(vitals.enumerated()), id: \.offset) { _, vital in
                    Label(UnifiedMapPeopleCopy.vitalShown(vital, now: now, locale: locale),
                          systemImage: UnifiedMapPeopleCopy.vitalSymbol(vital))
                        .labelStyle(UnifiedMapInlineSignalStyle())
                        .foregroundStyle(vitalTone(vital))
                }
            }
            .font(.footnote.weight(.semibold))
            .lineLimit(1)
            .accessibilityIdentifier("unifiedMap.card.vitals")
        }
    }

    private func vitalTone(_ vital: UnifiedMapCardVital) -> Color {
        switch vital {
        case .unwell: return MeeshyColors.warning
        case .callAvailable: return MeeshyColors.success
        case .steps, .lastSeen: return theme.textSecondary
        }
    }

    // MARK: - Les actions sous le pouce

    private var buttonsRow: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            ForEach(model.buttons, id: \.self) { button in
                buttonView(button)
            }
        }
    }

    @ViewBuilder
    private func buttonView(_ button: UnifiedMapCardButton) -> some View {
        switch button {
        case .directions:
            if let distance = UnifiedMapPeopleCopy.distance(model, locale: locale) {
                UnifiedMapCompactAction(title: distance, systemImage: "location.north.fill", tint: tint,
                                        label: UnifiedMapPeopleCopy.directionsLabel(distance), action: startDirections)
                    .accessibilityIdentifier("unifiedMap.card.directions")
            }
        case .authorizeDistance:
            UnifiedMapCompactAction(title: LocationMapCopy.directions, systemImage: "location.slash", tint: tint,
                                    label: UnifiedMapPeopleCopy.authorizeDistance, action: handlers.onAuthorizeLocation)
                .accessibilityIdentifier("unifiedMap.card.authorize")
        case .action(let action):
            actionView(action)
        }
    }

    @ViewBuilder
    private func actionView(_ action: UnifiedMapPersonAction) -> some View {
        switch action {
        case .call:
            if let onCall = handlers.onCall {
                UnifiedMapCompactAction(title: LocationMapCopy.call, systemImage: "phone", tint: tint, action: onCall)
            }
        case .write:
            if let onWrite = handlers.onWrite {
                UnifiedMapCompactAction(title: LocationMapCopy.write, systemImage: "bubble.left", tint: tint,
                                        action: onWrite)
            }
        case .talkie:
            UnifiedMapCompactAction(title: ProfileTalkieWording.tag, systemImage: "dot.radiowaves.left.and.right",
                                    tint: tint, hint: ProfileTalkieWording.hold, action: { talkieTapped() })
                .modifier(TalkieLongHoldModifier(sender: talkie, userId: model.id, displayName: model.name,
                                                 onHold: { talkieHeldAt = $0 ? .distantFuture : Date() }))
                .modifier(AnchoredOutcomeNoteModifier(note: $talkieNote))
                .accessibilityIdentifier("unifiedMap.card.talkie")
        case .bring:
            ProfileBringAction(viewModel: bring, displayName: model.name, tint: tint, hidesWhenExhausted: true,
                               isCompact: true)
        }
    }

    /// Un toucher simple dit le geste en note au-dessus du disque ; le relâchement d'un appui long, déjà parlé, ne le redit pas.
    private func talkieTapped() {
        guard let note = TalkieTapHint.note(heldAt: talkieHeldAt, now: Date()) else { return }
        talkieNote = note
    }

    // MARK: - Derrière ⋯

    private var overflowMenu: some View {
        Menu {
            ForEach(model.moreActions, id: \.self) { action in
                moreAction(action)
            }
            if model.directionsBehindMore {
                Button(action: startDirections) {
                    Label(LocationMapCopy.directions, systemImage: "location.north.fill")
                }
            }
            ForEach(model.overflow, id: \.self) { item in
                Button(action: { handlers.onOverflow(item) }) {
                    Label(Self.title(of: item, hasAsked: model.hasAskedExtend), meeshySymbol: Self.symbol(of: item))
                }
                .disabled(item == .askExtend && model.hasAskedExtend)
            }
        } label: {
            Image(systemName: "ellipsis")
                .font(.subheadline.weight(.semibold))
                .foregroundStyle(theme.textSecondary)
                .frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .accessibilityLabel(UnifiedMapPeopleCopy.more)
        .accessibilityIdentifier("unifiedMap.card.more")
    }

    /// Une action offerte que la loi ne pose pas sous le pouce. Talkie se tient et Bring se confirme : ni l'un ni
    /// l'autre ne vit dans un menu, ils restent donc absents s'ils sortent de la rangée visible.
    @ViewBuilder
    private func moreAction(_ action: UnifiedMapPersonAction) -> some View {
        switch action {
        case .call:
            if let onCall = handlers.onCall {
                Button(action: onCall) { Label(LocationMapCopy.call, systemImage: "phone") }
            }
        case .write:
            if let onWrite = handlers.onWrite {
                Button(action: onWrite) { Label(LocationMapCopy.write, systemImage: "bubble.left") }
            }
        case .talkie, .bring:
            EmptyView()
        }
    }

    static func title(of item: UnifiedMapCardOverflow, hasAsked: Bool) -> String {
        switch item {
        case .shareMine: return LocationMapCopy.shareMine
        case .askExtend: return hasAsked ? SharedLocationAskWording.asked : SharedLocationAskWording.extend
        case .history: return LocationMapCopy.history
        case .pullBattery: return BatteryAskWording.action
        case .askWhere: return LocationAskWording.action
        case .askWellbeing: return RelationCheckWording.menuTitle(.wellbeing)
        case .askCall: return RelationCheckWording.menuTitle(.call)
        case .withdrawMine: return LocationKnownWording.withdraw
        }
    }

    static func symbol(of item: UnifiedMapCardOverflow) -> String {
        switch item {
        case .shareMine: return MeeshySymbol.pin
        case .askExtend: return "hourglass"
        case .history: return "clock.arrow.circlepath"
        case .pullBattery: return "battery.50"
        case .askWhere: return "location.magnifyingglass"
        case .askWellbeing: return "heart.text.square"
        case .askCall: return "phone.arrow.up.right"
        case .withdrawMine: return "location.slash"
        }
    }
}

/// Un signe de ligne : le glyphe collé à son mot, plus serré qu'un `Label` ordinaire.
private struct UnifiedMapInlineSignalStyle: LabelStyle {
    func makeBody(configuration: Configuration) -> some View {
        HStack(spacing: MeeshySpacing.xxs) {
            configuration.icon
            configuration.title
        }
        .fixedSize()
    }
}
