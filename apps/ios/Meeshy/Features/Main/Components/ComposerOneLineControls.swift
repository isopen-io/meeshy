import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que la ligne garde d'un rendu à l'autre (#24353, #24355) : le palier du texte, qui a une mémoire
/// (hystérésis, B5), la rangée d'emojis demandée par l'icône emoji, la place que le champ fait au-dessus
/// de (+) et le focus qu'un menu de la ligne retient.
struct ComposerOneLineState: Equatable {
    var stage: ComposerOneLineLayout.Stage = .short
    var emojiRail = false
    /// Les portes que la hauteur du champ laisse tenir au-dessus de (+) (`ComposerOneLineLayout.aboveAddRoom`).
    var aboveAddRoom = 0
    var menuFocus = ComposerLineMenuFocus()
    /// Le glissé de réduction en cours, de 0 à 1 (D2).
    var reduceProgress: CGFloat = 0
    /// Un appui long vient d'ouvrir la caméra depuis (+) : son relâcher n'ouvre pas AUSSI le panneau (G5).
    var plusHold = ComposerHoldLatch()
}

/// **Un menu de la ligne garde le focus du champ** (#24546). Le menu système (langue, baguette, membres les
/// plus actifs) fait perdre le focus au champ : sans cette loi, la ligne repassait au repos sous le doigt —
/// la photo revenait et le menu de langue, sa porte partie, disparaissait. Le focus perdu reste « tenu » le
/// temps de son écho ; un menu ouvert pendant ce temps le retient, et la barre le rend au champ quand plus
/// aucune rangée de menu ne se montre. Les rangées se comptent : le contenu d'un menu paraît rangée par
/// rangée, et un sous-menu remplace celles de son parent sans que le menu se soit fermé.
nonisolated struct ComposerLineMenuFocus: Equatable, Sendable {
    /// Le temps pendant lequel un focus perdu peut encore être retenu par le menu qui s'ouvre.
    static let echo: Duration = .milliseconds(300)
    /// Le temps qu'un sous-menu met à remplacer son parent : passé ce délai sans rangée, le menu est fermé.
    static let settle: Duration = .milliseconds(120)
    /// Le temps laissé au champ pour retrouver le focus après le menu ; au-delà, la ligne repasse au repos.
    static let handBack: Duration = .milliseconds(600)

    private(set) var holds = false
    private var echoing = false
    private var visibleRows = 0

    var menuShowing: Bool { visibleRows > 0 }

    func engaged(fieldFocused: Bool) -> Bool { fieldFocused || holds || echoing }

    mutating func focusChanged(_ focused: Bool) {
        echoing = !focused
        if focused { holds = false }
    }

    mutating func echoEnded() { echoing = false }

    mutating func rowAppeared(fieldFocused: Bool) {
        visibleRows += 1
        if fieldFocused || echoing { holds = true }
    }

    mutating func rowDisappeared() { visibleRows = max(0, visibleRows - 1) }

    /// Le menu s'est refermé : `true` quand le champ doit retrouver le focus.
    var handsFocusBack: Bool { holds && !menuShowing }

    mutating func release() {
        guard !menuShowing else { return }
        holds = false
    }
}

/// **Un appui long n'est jamais AUSSI un toucher** (J1, #24546). Le bouton reçoit son relâcher après l'appui
/// long : le loquet le mange, quelle que soit la durée du doigt posé. Seul un NOUVEL appui le réarme — jamais
/// le signal de début qui accompagne la fin de l'appui long.
nonisolated struct ComposerHoldLatch: Equatable, Sendable {
    /// Un début d'appui plus proche que cela de l'appui long en est l'écho, pas un nouvel appui.
    static let echoInterval: TimeInterval = 0.25

    private var firedAt: Date?

    mutating func pressBegan(now: Date = Date()) {
        guard let firedAt, now.timeIntervalSince(firedAt) > Self.echoInterval else { return }
        self.firedAt = nil
    }

    mutating func fire(now: Date = Date()) { firedAt = now }

    /// Le toucher qui arrive : mangé une fois après un appui long.
    mutating func consumesTap() -> Bool {
        defer { firedAt = nil }
        return firedAt != nil
    }
}

/// **Un bouton à deux gestes** : le toucher, et l'appui long qui fait autre chose (#24353, J1). Le relâcher d'un
/// appui long ne touche pas AUSSI le bouton, et l'appui long a son action VoiceOver nommée : un geste caché
/// n'est jamais le seul chemin.
struct ComposerHoldButton<Content: View>: View {
    let label: String
    let holdName: String?
    let onTap: () -> Void
    let onHold: (() -> Void)?
    @ViewBuilder let content: Content

    @State private var hold = ComposerHoldLatch()

    var body: some View {
        Button(action: tap) { content }
            .buttonStyle(.plain)
            .simultaneousGesture(
                LongPressGesture(minimumDuration: ComposerCameraPress.longPressDuration,
                                 maximumDistance: ComposerCameraPress.longPressMaxMovement)
                    .onChanged { _ in hold.pressBegan() }
                    .onEnded { _ in fireHold() })
            .accessibilityLabel(label)
            .modifier(ComposerNamedHoldAction(name: holdName, perform: onHold))
    }

    private func tap() {
        guard !hold.consumesTap() else { return }
        onTap()
    }

    private func fireHold() {
        guard let onHold else { return }
        hold.fire()
        HapticFeedback.medium()
        onHold()
    }
}

/// L'appui long posé sur un bouton qui a déjà son toucher (G5, J1) : `onBegan` arme la garde du relâcher,
/// et VoiceOver reçoit l'action nommée.
struct ComposerHoldGesture: ViewModifier {
    let name: String
    let onBegan: () -> Void
    let onHold: (() -> Void)?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let onHold {
            content
                .simultaneousGesture(
                    LongPressGesture(minimumDuration: ComposerCameraPress.longPressDuration,
                                     maximumDistance: ComposerCameraPress.longPressMaxMovement)
                        .onChanged { _ in onBegan() }
                        .onEnded { _ in HapticFeedback.medium(); onHold() })
                .accessibilityAction(named: Text(name), onHold)
        } else {
            content
        }
    }
}

struct ComposerNamedHoldAction: ViewModifier {
    let name: String?
    let perform: (() -> Void)?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let name, let perform {
            content.accessibilityAction(named: Text(name), perform)
        } else {
            content
        }
    }
}

// MARK: - La baguette (E1, E4, E5)

/// **La baguette ouvre le MENU SYSTÈME, comme la langue** (#24546) : le toucher l'ouvre,
/// le menu porte ses sous-menus et leur retour, et dit à la barre quand il s'ouvre et se ferme. Elle porte la
/// couleur de ce qui est armé (`iconTint`) et le compte des effets ; il ne décide rien, il rend
/// `ComposerWandMenu.rows` et rend chaque choix à la barre.
struct ComposerWandMenuButton: View {
    let count: Int
    let tint: Color
    let rows: (ComposerWandMenu.Page) -> [ComposerWandMenu.Row]
    let ephemeral: EphemeralChoice?
    let onRow: (ComposerWandMenu.Row) -> Void
    let onEphemeral: (EphemeralChoice?) -> Void
    /// Reprendre les derniers effets : une action nommée pour VoiceOver, « Récemment ici » au doigt.
    let onReapply: (() -> Void)?
    let onPresentationChange: (Bool) -> Void

    var body: some View {
        Menu {
            reported(menuContent)
        } label: {
            glyph
        }
        .padding(.vertical, -7)
        .accessibilityLabel(ComposerWandCopy.button)
        .accessibilityValue(count > 0 ? ComposerWandCopy.armed(count) : "")
        .modifier(ComposerNamedHoldAction(name: ComposerWandCopy.reapply, perform: onReapply))
    }

    private var glyph: some View {
        ZStack(alignment: .topTrailing) {
            ComposerGlassDoorGlyph(symbol: ComposerWandMenu.wandSymbol, tint: tint, width: ComposerBarMetrics.fieldDoorWidth)
            if count > 0 {
                Text("\(count)")
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(.white)
                    .padding(.horizontal, MeeshySpacing.xxs + 1)
                    .background(Capsule().fill(tint))
                    .offset(x: -MeeshySpacing.xs, y: MeeshySpacing.xs)
                    .accessibilityHidden(true)
            }
        }
    }

    @ViewBuilder
    private var menuContent: some View {
        let root = rows(.root)
        let protections = root.filter(ComposerWandCopy.isToggle)
        if !protections.isEmpty {
            Section(ComposerWandCopy.title(.root)) {
                ForEach(protections, id: \.self, content: item)
            }
        }
        ForEach(root.filter { !ComposerWandCopy.isToggle($0) && !ComposerWandCopy.isHeader($0) }, id: \.self, content: item)
    }

    @ViewBuilder
    private func item(_ row: ComposerWandMenu.Row) -> some View {
        switch row {
        case .toggle(.ephemeral, _):
            ephemeralMenu
        case .submenu(let page, _):
            Menu {
                reported(ForEach(rows(page), id: \.self, content: leaf))
            } label: {
                Label(ComposerWandCopy.label(row), systemImage: ComposerWandCopy.symbol(row))
            }
        case .clearAll:
            Button(role: .destructive) { onRow(row) } label: {
                Label(ComposerWandCopy.label(row), systemImage: ComposerWandCopy.symbol(row))
            }
        default:
            leaf(row)
        }
    }

    /// Les rangées d'un menu, sous-menus compris, disent à la barre quand elles paraissent et s'en vont.
    private func reported<Rows: View>(_ rows: Rows) -> some View {
        rows.onAppear { onPresentationChange(true) }.onDisappear { onPresentationChange(false) }
    }

    /// Une case qui se coche, ou une combinaison récente à reposer.
    @ViewBuilder
    private func leaf(_ row: ComposerWandMenu.Row) -> some View {
        switch row {
        case .toggle(_, let checked):
            Toggle(isOn: Binding(get: { checked }, set: { _ in onRow(row) })) {
                Label(ComposerWandCopy.label(row), systemImage: ComposerWandCopy.symbol(row))
            }
        case .recent:
            Button { onRow(row) } label: {
                Label(ComposerWandCopy.label(row), systemImage: ComposerWandCopy.symbol(row))
            }
        default:
            EmptyView()
        }
    }

    /// L'éphémère offre ses durées dans le menu : « Désactivé », puis chaque durée, la courante cochée.
    private var ephemeralMenu: some View {
        Menu {
            reported(ForEach(Array(ComposerWandMenu.ephemeralChoices.enumerated()), id: \.offset) { _, choice in
                Button { onEphemeral(choice) } label: {
                    if choice == ephemeral {
                        Label(ComposerWandCopy.ephemeralLabel(choice), systemImage: "checkmark")
                    } else {
                        Text(ComposerWandCopy.ephemeralLabel(choice))
                    }
                }
            })
        } label: {
            Label(ComposerWandCopy.ephemeralTitle(ephemeral), systemImage: ComposerWandMenu.Effect.ephemeral.symbol)
        }
    }
}

// MARK: - Les mots et les icônes du menu (E2)

nonisolated enum ComposerWandCopy {
    static var button: String { String(localized: "composer.effects.add", defaultValue: "Ajouter des effets au message", bundle: .main) }
    static var reapply: String { String(localized: "composer.wand.reapply", defaultValue: "Reprendre les derniers effets", bundle: .main) }

    static func armed(_ count: Int) -> String {
        String(localized: "composer.effects.active", defaultValue: "\(count) effet(s) actif(s)", bundle: .main)
    }

    static func title(_ page: ComposerWandMenu.Page) -> String {
        switch page {
        case .root: return String(localized: "composer.wand.protection", defaultValue: "Protection", bundle: .main)
        case .appearance: return String(localized: "composer.wand.appearance", defaultValue: "Apparition", bundle: .main)
        case .continuous: return String(localized: "composer.wand.continuous", defaultValue: "En continu", bundle: .main)
        case .recent: return String(localized: "composer.wand.recent", defaultValue: "Récemment ici", bundle: .main)
        }
    }

    static func label(_ effect: ComposerWandMenu.Effect) -> String {
        switch effect {
        case .ephemeral: return String(localized: "composer.wand.ephemeral", defaultValue: "Éphémère", bundle: .main)
        case .flag(let flag, _): return flagLabel(flag)
        }
    }

    private static func flagLabel(_ flag: MessageEffectFlags) -> String {
        switch flag {
        case .blurred: return String(localized: "composer.blur.label", defaultValue: "Flou", bundle: .main)
        case .viewOnce: return String(localized: "protection.viewOnce", defaultValue: "Vue unique", bundle: .main)
        case .shake: return String(localized: "effects.shake", defaultValue: "Secousse", bundle: .main)
        case .zoom: return String(localized: "effects.zoom", defaultValue: "Zoom", bundle: .main)
        case .explode: return String(localized: "effects.explode", defaultValue: "Explosion", bundle: .main)
        case .confetti: return String(localized: "effects.confetti", defaultValue: "Confettis", bundle: .main)
        case .fireworks: return String(localized: "effects.fireworks", defaultValue: "Feux d'artifice", bundle: .main)
        case .waoo: return String(localized: "effects.waoo", defaultValue: "Waouh", bundle: .main)
        case .glow: return String(localized: "effects.glow", defaultValue: "Lueur", bundle: .main)
        case .pulse: return String(localized: "effects.pulse", defaultValue: "Pulsation", bundle: .main)
        case .rainbow: return String(localized: "effects.rainbow", defaultValue: "Arc-en-ciel", bundle: .main)
        default: return String(localized: "effects.sparkle", defaultValue: "Scintillant", bundle: .main)
        }
    }

    static func label(_ row: ComposerWandMenu.Row) -> String {
        switch row {
        case .header(let page): return title(page)
        case .toggle(let effect, _): return label(effect)
        case .submenu(let page, let armed): return armed > 0 ? "\(title(page)) · \(armed)" : title(page)
        case .recent(let combo): return ComposerWandMenu.orderedEffects.filter(combo.contains).map { label($0) }.joined(separator: " · ")
        case .clearAll: return String(localized: "effects.clear-all", defaultValue: "Tout effacer", bundle: .main)
        }
    }

    static func symbol(_ row: ComposerWandMenu.Row) -> String {
        switch row {
        case .header: return ""
        case .toggle(let effect, _): return effect.symbol
        case .submenu(.appearance, _): return "sparkles"
        case .submenu(.continuous, _): return "infinity"
        case .submenu: return "clock.arrow.circlepath"
        case .recent(let combo): return combo.symbol
        case .clearAll: return "xmark.circle"
        }
    }

    static func isToggle(_ row: ComposerWandMenu.Row) -> Bool {
        if case .toggle = row { return true }
        return false
    }

    static func isHeader(_ row: ComposerWandMenu.Row) -> Bool {
        if case .header = row { return true }
        return false
    }

    /// « Éphémère », suivi de la durée armée.
    @MainActor static func ephemeralTitle(_ choice: EphemeralChoice?) -> String {
        let name = label(ComposerWandMenu.Effect.ephemeral)
        return choice.map { "\(name) · \(EphemeralChoiceCopy.chipLabel($0))" } ?? name
    }

    @MainActor static func ephemeralLabel(_ choice: EphemeralChoice?) -> String {
        choice.map(EphemeralChoiceCopy.chipLabel) ?? String(localized: "composer.ephemeral.off", defaultValue: "Désactivé", bundle: .main)
    }

    static func isChecked(_ row: ComposerWandMenu.Row) -> Bool {
        if case .toggle(_, let checked) = row { return checked }
        return false
    }
}

// MARK: - Réduire la barre (D1, D2, D4)

/// **Glisser vers le bas réduit la barre**, depuis (+), Envoyer ou le sticker seulement — jamais depuis le texte
/// (#24354). Le glissé suit le doigt ; relâché avant `commitFraction` de sa course, il s'annule.
nonisolated enum ComposerReduceSwipe {
    static let course: CGFloat = 80
    static let commitFraction: CGFloat = 0.8

    static func progress(translation: CGFloat) -> CGFloat { min(max(translation / course, 0), 1) }
    static func commits(translation: CGFloat) -> Bool { progress(translation: translation) >= commitFraction }
}

/// Posé sur une porte qui sait réduire : le doigt pilote `progress`, la barre le rend.
struct ComposerReduceSwipeModifier: ViewModifier {
    let progress: Binding<CGFloat>
    let onReduce: (() -> Void)?

    @ViewBuilder
    func body(content: Content) -> some View {
        if let onReduce {
            content
                .simultaneousGesture(
                    DragGesture(minimumDistance: 12)
                        .onChanged { progress.wrappedValue = ComposerReduceSwipe.progress(translation: $0.translation.height) }
                        .onEnded { value in
                            let commits = ComposerReduceSwipe.commits(translation: value.translation.height)
                            withAnimation(MeeshyMotion.animation(.rise, reduce: false)) { progress.wrappedValue = 0 }
                            if commits { onReduce() }
                        })
                .accessibilityAction(named: Text(String(localized: "composer.reduce", defaultValue: "Réduire", bundle: .main)), onReduce)
        } else {
            content
        }
    }
}

/// Ce que la ligne anime : le palier du texte et la place au-dessus de (+) ; le glissé de réduction, lui,
/// suit le doigt sans animation (D2).
struct ComposerOneLineMotion: ViewModifier {
    let state: ComposerOneLineState

    func body(content: Content) -> some View {
        content
            .offset(y: state.reduceProgress * ComposerReduceSwipe.course / 2)
            .meeshyMotion(.rise, value: state.stage)
            .meeshyMotion(.rise, value: state.aboveAddRoom)
    }
}

/// Ce que la barre dit à son repli : un contenu attend (D3). Remonte par préférence, la barre restant montée
/// quand elle est réduite.
nonisolated struct ComposerPendingContentKey: PreferenceKey {
    static var defaultValue: Bool { false }

    static func reduce(value: inout Bool, nextValue: () -> Bool) {
        value = value || nextValue()
    }
}

/// **Ce que la baguette lit et pose sur la barre** (#24355) : la combinaison
/// courante, ses dernières combinaisons dans la conversation, et ce que fait
/// une rangée du menu. Une protection imposée par le message cité reste en place.
struct ComposerWandChoice {
    let effects: Binding<MessageEffects>
    let blur: Binding<Bool>
    let viewOnce: Binding<Bool>
    let ephemeral: Binding<EphemeralChoice?>
    let imposed: ReplyProtectionContagion.Imposed
    let scope: String?

    var combo: ComposerWandMenu.Combo {
        let flags = effects.wrappedValue.flags
            .union(blur.wrappedValue ? .blurred : [])
            .union(viewOnce.wrappedValue ? .viewOnce : [])
        return .init(flags: flags, ephemeral: ephemeral.wrappedValue)
    }

    var recents: [ComposerWandMenu.Combo] {
        scope.map { ComposerWandRecentsStore().recents(scope: $0) } ?? []
    }

    func apply(_ combo: ComposerWandMenu.Combo) {
        if imposed.ephemeral == nil { ephemeral.wrappedValue = combo.ephemeralChoice }
        if !imposed.blurred { blur.wrappedValue = combo.effectFlags.contains(.blurred) }
        viewOnce.wrappedValue = combo.effectFlags.contains(.viewOnce)
        effects.wrappedValue.flags = ComposerWandMenu.messageFlags(applying: combo, over: effects.wrappedValue.flags)
    }

    /// Retenue à l'envoi : l'appui long la repose (G3).
    func record() {
        if let scope { ComposerWandRecentsStore().record(combo, scope: scope) }
    }

    /// Pose ce que la rangée choisit ; un en-tête ou un sous-menu ne pose rien.
    func handle(_ row: ComposerWandMenu.Row) {
        switch row {
        case .header, .submenu: return
        case .toggle(let effect, _):
            apply(ComposerWandMenu.toggling(effect, in: combo, defaultEphemeral: ComposerWandMenu.defaultEphemeral))
        case .recent(let chosen): apply(chosen)
        case .clearAll: apply(.init(flags: [], ephemeral: nil))
        }
    }

    /// La durée de l'éphémère choisie dans le menu, sauf si le message cité l'impose.
    func choose(ephemeral choice: EphemeralChoice?) {
        guard imposed.ephemeral == nil else { return }
        ephemeral.wrappedValue = choice
    }
}
