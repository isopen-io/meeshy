import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - La durée de vie des messages, dans l'en-tête du fil (#26334, planche #26338)

/// Ce que l'en-tête dit de la durée de vie des messages : « 7 jours », ou « 7 j » là où la place manque, et la phrase
/// que VoiceOver dit. Il dit la CONVERSATION ; la flamme reste au message. Désactivée, il n'y a rien à dire.
nonisolated struct ConversationHeaderLifetime: Equatable {
    let long: String
    let short: String
    let spoken: String

    init?(seconds: Int?, language: String? = Bundle.main.preferredLocalizations.first) {
        guard let seconds,
              let phrase = MessageLifetimeText.text(seconds: seconds, language: language),
              let compact = MessageLifetimeText.text(seconds: seconds, language: language, style: .compact) else { return nil }
        // En arabe, c'est la phrase qui abrège l'heure et la minute.
        let forms = phrase.count < compact.count ? (long: compact, short: phrase) : (long: phrase, short: compact)
        long = forms.long
        short = forms.short
        spoken = String(format: String(localized: "conversation.header.lifetime", defaultValue: "Durée de vie des messages : %@", bundle: .main), forms.long)
    }
}

/// Le sablier et sa valeur, sur une ligne : la forme longue quand elle tient, la courte sinon. Très agrandie, la courte
/// se réduit avant de se couper.
private struct ConversationHeaderLifetimeLine: View {
    let lifetime: ConversationHeaderLifetime
    let glyphSize: CGFloat
    let textSize: CGFloat
    let gap: CGFloat

    var body: some View {
        ViewThatFits(in: .horizontal) {
            row(lifetime.long)
            row(lifetime.short)
        }
    }

    private func row(_ value: String) -> some View {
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
            ConversationHeaderLifetimeLine(lifetime: lifetime, glyphSize: MeeshyIconSize.sm, textSize: MeeshyFont.subheadSize, gap: MeeshySpacing.xs)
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
        ConversationHeaderLifetimeLine(lifetime: lifetime, glyphSize: MeeshyIconSize.xxs, textSize: MeeshyFont.microSize, gap: MeeshySpacing.xxs)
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
    /// Rangée où même la forme courte ne tient pas (un direct avec Bring et talkie) : le sablier passe SOUS les actions
    /// plutôt que d'en pousser une hors de l'écran ou d'y perdre sa valeur.
    static func hangs(lifetime: CGFloat, actions: CGFloat, width: CGFloat) -> Bool {
        lifetime + actions > width
    }

    /// La place laissée au sablier, qui y prend sa forme longue si elle tient : sous la rangée, il a toute sa largeur.
    static func room(lifetime: CGFloat, actions: CGFloat, width: CGFloat) -> CGFloat {
        hangs(lifetime: lifetime, actions: actions, width: width) ? width : width - actions
    }
}

private nonisolated struct ConversationHeaderLifetimeSlot: LayoutValueKey {
    static let defaultValue = false
}

/// La hauteur est celle de la rangée seule : sous elle, le sablier PEND, et le fil garde sa place.
private nonisolated struct ConversationHeaderFoldedLayout: Layout {

    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let actions = actionsSize(subviews, width: proposal.width)
        let lifetime = lifetimeSizes(subviews)
        let width = proposal.width.flatMap { $0.isFinite ? $0 : nil } ?? lifetime.long.width + actions.width
        let hangs = ConversationHeaderFoldedFit.hangs(lifetime: lifetime.short.width, actions: actions.width, width: width)
        return CGSize(width: width, height: hangs ? actions.height : max(actions.height, lifetime.long.height))
    }

    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        let actions = actionsSize(subviews, width: bounds.width)
        let lifetime = lifetimeSizes(subviews)
        let hangs = ConversationHeaderFoldedFit.hangs(lifetime: lifetime.short.width, actions: actions.width, width: bounds.width)
        let room = ConversationHeaderFoldedFit.room(lifetime: lifetime.short.width, actions: actions.width, width: bounds.width)
        for subview in subviews {
            if subview[ConversationHeaderLifetimeSlot.self] {
                subview.place(
                    at: CGPoint(x: bounds.minX, y: hangs ? bounds.maxY : bounds.midY),
                    anchor: hangs ? .topLeading : .leading,
                    proposal: ProposedViewSize(width: room, height: lifetime.long.height)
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

    /// Les deux places du sablier : la courte est celle qu'il prend dès que la longue ne tient plus.
    private func lifetimeSizes(_ subviews: Subviews) -> (long: CGSize, short: CGSize) {
        guard let lifetime = subviews.first(where: { $0[ConversationHeaderLifetimeSlot.self] }) else { return (.zero, .zero) }
        let long = lifetime.sizeThatFits(.unspecified)
        return (long, lifetime.sizeThatFits(ProposedViewSize(width: long.width - 1, height: nil)))
    }
}
