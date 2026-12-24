import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La durée de vie des messages, dans l'en-tête du fil (#26334, planche #26338)

/// Ce que l'en-tête dit de la durée de vie des messages : la valeur qui se lit, la phrase que VoiceOver dit. Il dit la
/// CONVERSATION ; la flamme reste au message. Désactivée, il n'y a rien à dire.
nonisolated struct ConversationHeaderLifetime: Equatable {
    let value: String
    let spoken: String

    init?(seconds: Int?, language: String? = Bundle.main.preferredLocalizations.first) {
        guard let seconds,
              let value = MessageLifetimeText.text(seconds: seconds, language: language, style: .compact),
              let phrase = MessageLifetimeText.text(seconds: seconds, language: language) else { return nil }
        self.value = value
        spoken = String(format: String(localized: "conversation.header.lifetime", defaultValue: "Durée de vie des messages : %@", bundle: .main), phrase)
    }
}

/// Le sablier et sa valeur, sur une ligne : très agrandie, la valeur se réduit avant de se couper.
private struct ConversationHeaderLifetimeLine: View {
    let value: String
    let glyphSize: CGFloat
    let textSize: CGFloat
    let gap: CGFloat

    var body: some View {
        HStack(spacing: gap) {
            Image(systemName: "hourglass")
                .font(MeeshyFont.relative(glyphSize, weight: .semibold))
            Text(verbatim: value)
                .font(MeeshyFont.relative(textSize, weight: .semibold))
                .lineLimit(1)
                .minimumScaleFactor(0.7)
        }
    }
}

/// L'en-tête REPLIÉ et la barre de frappe (F1) : une pastille du verre voisin, à l'encre du texte — l'accent, pâle, ne
/// se lirait pas sur le verre.
struct ConversationHeaderLifetimePill: View {
    let lifetime: ConversationHeaderLifetime
    let accentColor: String
    let onOpen: () -> Void

    @Environment(\.colorScheme) private var colorScheme

    var body: some View {
        Button(action: onOpen) {
            ConversationHeaderLifetimeLine(value: lifetime.value, glyphSize: MeeshyIconSize.sm, textSize: MeeshyFont.subheadSize, gap: MeeshySpacing.xs)
                .foregroundStyle(MeeshyColors.textPrimary(isDark: colorScheme == .dark))
                .padding(.leading, MeeshySpacing.sm)
                .padding(.trailing, MeeshySpacing.smPlus)
                .frame(minHeight: ConversationHeaderGlassGlyph.diameter)
                .modifier(ConversationHeaderGlassSurface(shape: Capsule(), accentHex: accentColor))
                .meeshyTapTarget()
        }
        .buttonStyle(MeeshyGlassPressStyle())
        .accessibilityLabel(lifetime.spoken)
        .accessibilityHint(String(localized: "conversation.view.open_info", bundle: .main))
        .accessibilityIdentifier("conversation.header.lifetime")
    }
}

/// Le même, sous le nom, quand l'en-tête le montre (F2) : au gabarit de la puce de chiffrement. Sans `onOpen` — un
/// invité n'a pas de réglages —, il se lit et ne se touche pas.
struct ConversationHeaderLifetimeChip: View {
    let lifetime: ConversationHeaderLifetime
    let accentColor: String
    let onOpen: (() -> Void)?

    var body: some View {
        if let onOpen {
            Button(action: onOpen) {
                line.contentShape(Rectangle())
            }
            .accessibilityLabel(lifetime.spoken)
            .accessibilityHint(String(localized: "conversation.view.open_info", bundle: .main))
            .accessibilityIdentifier("conversation.header.lifetime")
        } else {
            line
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(lifetime.spoken)
        }
    }

    private var line: some View {
        ConversationHeaderLifetimeLine(value: lifetime.value, glyphSize: MeeshyIconSize.xxs, textSize: MeeshyFont.microSize, gap: MeeshySpacing.xxs)
            .foregroundStyle(Color(hex: accentColor))
            .padding(.vertical, MeeshySpacing.xxs)
    }
}

// MARK: - La rangée de l'en-tête replié

/// Le sablier à côté du retour, les actions au bord de fin.
struct ConversationHeaderFoldedRow<Actions: View>: View {
    let lifetime: ConversationHeaderLifetime?
    let accentColor: String
    let onOpenLifetime: () -> Void
    @ViewBuilder let actionButtons: () -> Actions

    var body: some View {
        ConversationHeaderFoldedLayout {
            if let lifetime {
                ConversationHeaderLifetimePill(lifetime: lifetime, accentColor: accentColor, onOpen: onOpenLifetime)
                    .modifier(HeaderHangingBottomReport())
                    .layoutValue(key: ConversationHeaderLifetimeSlot.self, value: true)
            }
            actionButtons()
        }
    }
}

/// Le bas du sablier compte dans celui que l'en-tête déclare à la barre, comme la flamme de l'avatar (#25194).
private struct HeaderHangingBottomReport: ViewModifier {
    func body(content: Content) -> some View {
        content.background {
            GeometryReader { proxy in
                Color.clear.preference(key: HeaderHangingBottomKey.self,
                                       value: proxy.frame(in: .named(HeaderFlameHanging.space)).maxY)
            }
        }
    }
}

nonisolated enum ConversationHeaderFoldedFit {
    /// Rangée pleine (un direct avec Bring et talkie) : le sablier passe SOUS les actions plutôt que d'en pousser une
    /// hors de l'écran ou d'y perdre sa valeur.
    static func hangs(lifetime: CGFloat, actions: CGFloat, width: CGFloat) -> Bool {
        lifetime + actions > width
    }
}

private nonisolated struct ConversationHeaderLifetimeSlot: LayoutValueKey {
    static let defaultValue = false
}

/// La hauteur est celle de la rangée seule : sous elle, le sablier PEND, et le fil garde sa place.
private nonisolated struct ConversationHeaderFoldedLayout: Layout {

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let actions = actionsSize(subviews, width: proposal.width)
        let lifetime = lifetimeSize(subviews)
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? lifetime.width + actions.width
        let hangs = ConversationHeaderFoldedFit.hangs(lifetime: lifetime.width, actions: actions.width, width: width)
        return CGSize(width: width, height: hangs ? actions.height : max(actions.height, lifetime.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let actions = actionsSize(subviews, width: bounds.width)
        let lifetime = lifetimeSize(subviews)
        let hangs = ConversationHeaderFoldedFit.hangs(lifetime: lifetime.width, actions: actions.width, width: bounds.width)
        for subview in subviews {
            if subview[ConversationHeaderLifetimeSlot.self] {
                subview.place(
                    at: CGPoint(x: bounds.minX, y: hangs ? bounds.maxY : bounds.midY),
                    anchor: hangs ? .topLeading : .leading,
                    proposal: ProposedViewSize(width: min(lifetime.width, bounds.width), height: lifetime.height)
                )
            } else {
                subview.place(
                    at: CGPoint(x: bounds.maxX, y: bounds.midY), anchor: .trailing,
                    proposal: ProposedViewSize(width: actions.width, height: actions.height)
                )
            }
        }
    }

    private func actionsSize(_ subviews: Subviews, width: CGFloat?) -> CGSize {
        guard let actions = subviews.first(where: { !$0[ConversationHeaderLifetimeSlot.self] }) else { return .zero }
        return actions.sizeThatFits(ProposedViewSize(width: width, height: nil))
    }

    private func lifetimeSize(_ subviews: Subviews) -> CGSize {
        subviews.first(where: { $0[ConversationHeaderLifetimeSlot.self] })?.sizeThatFits(.unspecified) ?? .zero
    }
}
