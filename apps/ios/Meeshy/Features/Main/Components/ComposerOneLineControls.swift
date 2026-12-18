import SwiftUI
import MeeshySDK
import MeeshyUI

/// Ce que la ligne garde d'un rendu à l'autre (#24353, #24355) : le palier du texte, qui a une mémoire
/// (hystérésis, B5), la page ouverte du menu de la baguette (`nil` : fermé) et la rangée d'emojis
/// demandée par l'icône emoji.
struct ComposerOneLineState: Equatable {
    var stage: ComposerOneLineLayout.Stage = .short
    var wandPage: ComposerWandMenu.Page?
    var emojiRail = false
    /// Le glissé de réduction en cours, de 0 à 1 (D2).
    var reduceProgress: CGFloat = 0
    /// Un appui long vient d'ouvrir la caméra depuis (+) : son relâcher n'ouvre pas AUSSI le panneau (G5).
    var plusHeld = false

    var wandOpen: Bool { wandPage != nil }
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

    @State private var held = false

    var body: some View {
        Button(action: tap) { content }
            .buttonStyle(.plain)
            .simultaneousGesture(
                LongPressGesture(minimumDuration: ComposerCameraPress.longPressDuration,
                                 maximumDistance: ComposerCameraPress.longPressMaxMovement)
                    .onChanged { _ in held = false }
                    .onEnded { _ in hold() })
            .accessibilityLabel(label)
            .modifier(ComposerNamedHoldAction(name: holdName, perform: onHold))
    }

    private func tap() {
        guard ComposerCameraPress.tapOpensCamera(longPressFired: held) else {
            held = false
            return
        }
        HapticFeedback.light()
        onTap()
    }

    private func hold() {
        guard let onHold else { return }
        held = true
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

/// La baguette : toucher ouvre le menu, l'appui long reprend la dernière combinaison de la conversation.
/// Elle porte la couleur de ce qui est armé (`iconTint`) et le compte des effets.
struct ComposerWandButton: View {
    let count: Int
    let tint: Color
    let isOpen: Bool
    let onTap: () -> Void
    let onReapply: (() -> Void)?

    var body: some View {
        ComposerHoldButton(label: ComposerWandCopy.button, holdName: ComposerWandCopy.reapply,
                           onTap: onTap, onHold: onReapply) {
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
        .padding(.vertical, -7)
        .accessibilityValue(count > 0 ? ComposerWandCopy.armed(count) : "")
        .accessibilityAddTraits(isOpen ? .isSelected : [])
    }
}

/// Le menu de la baguette, posé dans la bande au-dessus du champ. Il ne décide rien : il rend
/// `ComposerWandMenu.rows` et rend chaque toucher à la barre.
struct ComposerWandMenuPanel: View {
    let page: ComposerWandMenu.Page
    let rows: [ComposerWandMenu.Row]
    let tint: Color
    let muted: Color
    let surface: Color
    let onRow: (ComposerWandMenu.Row) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { _, row in
                rowView(row)
            }
        }
        .padding(.vertical, MeeshySpacing.xs)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .fill(surface)
                .overlay(RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                    .stroke(tint.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline))
        )
        .padding(.horizontal, MeeshySpacing.sm)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(ComposerWandCopy.title(page))
    }

    @ViewBuilder
    private func rowView(_ row: ComposerWandMenu.Row) -> some View {
        if case .header(let page) = row {
            Text(ComposerWandCopy.title(page))
                .font(.caption2.weight(.semibold))
                .foregroundStyle(muted)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.top, MeeshySpacing.xs)
                .accessibilityAddTraits(.isHeader)
        } else {
            Button { onRow(row) } label: { rowLabel(row) }
                .buttonStyle(.plain)
                .accessibilityLabel(ComposerWandCopy.label(row))
                .accessibilityAddTraits(ComposerWandCopy.isChecked(row) ? .isSelected : [])
        }
    }

    private func rowLabel(_ row: ComposerWandMenu.Row) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: ComposerWandCopy.symbol(row))
                .font(.callout)
                .frame(width: 24)
                .foregroundStyle(row == .clearAll ? MeeshyColors.error : tint)
            Text(ComposerWandCopy.label(row))
                .font(.subheadline)
                .foregroundStyle(row == .clearAll ? MeeshyColors.error : Color.primary)
                .lineLimit(1)
            Spacer(minLength: MeeshySpacing.sm)
            trailing(row)
        }
        .padding(.horizontal, MeeshySpacing.md)
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .contentShape(Rectangle())
    }

    @ViewBuilder
    private func trailing(_ row: ComposerWandMenu.Row) -> some View {
        switch row {
        case .toggle(_, let checked) where checked:
            Image(systemName: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(tint)
        case .submenu(_, let armed):
            HStack(spacing: MeeshySpacing.xs) {
                if armed > 0 { Text("\(armed)").font(.caption.weight(.semibold)).foregroundStyle(tint) }
                Image(systemName: "chevron.forward").font(.caption.weight(.semibold)).foregroundStyle(muted)
            }
        default:
            EmptyView()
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
        case .submenu(let page, _): return title(page)
        case .recent(let combo): return ComposerWandMenu.orderedEffects.filter(combo.contains).map { label($0) }.joined(separator: " · ")
        case .back: return String(localized: "common.back", defaultValue: "Retour", bundle: .main)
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
        case .back: return "chevron.backward"
        case .clearAll: return "xmark.circle"
        }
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

/// Ce que la ligne anime : le menu de la baguette et le palier du texte ; le glissé de réduction, lui,
/// suit le doigt sans animation (D2).
struct ComposerOneLineMotion: ViewModifier {
    let state: ComposerOneLineState

    func body(content: Content) -> some View {
        content
            .offset(y: state.reduceProgress * ComposerReduceSwipe.course / 2)
            .meeshyMotion(.rise, value: state.wandPage)
            .meeshyMotion(.rise, value: state.stage)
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

    /// Pose ce que la rangée choisit et rend la page qui suit (`nil` : menu fermé).
    func handle(_ row: ComposerWandMenu.Row, page: ComposerWandMenu.Page?) -> ComposerWandMenu.Page? {
        switch row {
        case .header: return page
        case .toggle(let effect, _):
            apply(ComposerWandMenu.toggling(effect, in: combo, defaultEphemeral: ComposerWandMenu.defaultEphemeral))
            return page
        case .submenu(let next, _): return next
        case .back: return .root
        case .recent(let chosen): apply(chosen); return nil
        case .clearAll: apply(.init(flags: [], ephemeral: nil)); return nil
        }
    }
}
