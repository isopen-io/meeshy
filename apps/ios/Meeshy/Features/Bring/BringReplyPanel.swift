import SwiftUI
import MeeshySDK
import MeeshyUI

/// Une phrase prête du Bring (#26042) : son texte, ce que VoiceOver en dit, sa petite icône.
struct BringPhraseItem: Identifiable, Equatable {
    let id: String
    let title: String
    let spoken: String
    let symbol: String
    /// Prend toute la largeur au lieu de partager sa rangée.
    var spansRow = false
}

/// Des phrases prêtes qui se touchent (#26042) : deux colonnes, ou une seule en très grand texte. Toucher une phrase
/// l'envoie : rien ne reste choisi.
struct BringPhraseGrid: View {
    let label: String
    let items: [BringPhraseItem]
    let tint: Color
    let onSelect: (String) -> Void
    @Environment(\.dynamicTypeSize) private var typeSize

    var body: some View {
        VStack(spacing: MeeshySpacing.sm) {
            ForEach(rows.map { AsyncRenderRow(id: $0.first?.id, content: line($0)) }, content: asyncRenderRowContent)
        }
        .accessibilityElement(children: .contain)
        .accessibilityLabel(label)
    }

    /// Le panneau mesure cette grille dans un `ViewThatFits` : ses rangées se construisent dans le `body` (#26135).
    private func line(_ row: [BringPhraseItem]) -> some View {
        HStack(spacing: MeeshySpacing.sm) {
            ForEach(row.map { AsyncRenderRow(id: $0.id, content: phrase($0)) }, content: asyncRenderRowContent)
        }
        .fixedSize(horizontal: false, vertical: true)
    }

    private func phrase(_ item: BringPhraseItem) -> some View {
        Button { onSelect(item.id) } label: { EmptyView() }
            .buttonStyle(BringPhraseStyle(item: item, tint: tint))
            .accessibilityLabel(item.spoken)
    }

    private var rows: [[BringPhraseItem]] {
        guard !typeSize.isAccessibilitySize else { return items.map { [$0] } }
        let paired = items.filter { !$0.spansRow }
        return stride(from: 0, to: paired.count, by: 2).map { Array(paired[$0..<min($0 + 2, paired.count)]) }
            + items.filter(\.spansRow).map { [$0] }
    }
}

/// Ce qui se pose sur le fond d'une sonnerie. En sombre, la surface sombre du kit sous ses deux voiles : un seul
/// laissait les réponses trop proches du bas du fond, plus clair que le haut (#26264).
struct BringRaisedSurface: View {
    let radius: CGFloat
    let light: Color
    let isDark: Bool

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: radius, style: .continuous)
        shape.fill(isDark ? MeeshyColors.indigo950 : light)
            .overlay {
                if isDark {
                    shape.fill(MeeshyColors.surfaceFill(isDark: true))
                    shape.fill(MeeshyColors.controlFill(isDark: true))
                    shape.strokeBorder(MeeshyColors.hairline(isDark: true), lineWidth: 1)
                }
            }
    }
}

/// La tuile d'une phrase : une petite icône, puis les mots, sur la même ligne. L'icône ne grandit pas avec le texte.
struct BringPhraseStyle: ButtonStyle {
    let item: BringPhraseItem
    let tint: Color
    /// Petit iPhone : la tuile se resserre, et la réponse suivante dépasse nettement du bord.
    var isCompact = false
    /// Dans la rangée qui défile, la tuile se mesure serrée et `BringReplyRow` lui rend sa marge, répartie de part et d'autre.
    var isInRow = false
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.isEnabled) private var isEnabled

    static let minHeight: CGFloat = 52

    func makeBody(configuration: Configuration) -> some View {
        let isDark = colorScheme == .dark
        return HStack(spacing: isCompact ? MeeshySpacing.xsPlus : MeeshySpacing.sm) {
            Image(systemName: item.symbol)
                .resizable()
                .scaledToFit()
                .frame(width: MeeshyIconSize.sm, height: MeeshyIconSize.sm)
                .foregroundStyle(tint)
                .accessibilityHidden(true)
            Text(item.title)
                .font((isCompact ? Font.subheadline : .body).weight(.semibold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .multilineTextAlignment(.leading)
                .fixedSize(horizontal: false, vertical: true)
                .dynamicTypeSize(...DynamicTypeSize.accessibility3)
        }
        .padding(.horizontal, (isCompact ? MeeshySpacing.smPlus : MeeshySpacing.md) - (isInRow ? BringReplyRowRule.lent / 2 : 0))
        .padding(.vertical, MeeshySpacing.xs)
        .frame(maxWidth: .infinity, minHeight: Self.minHeight, maxHeight: .infinity, alignment: isInRow ? .center : .leading)
        .background {
            BringRaisedSurface(radius: MeeshyRadius.lg, light: MeeshyColors.backgroundSecondary(isDark: false), isDark: isDark)
        }
        .contentShape(Rectangle())
        .opacity(isEnabled ? (configuration.isPressed ? 0.6 : 1) : 0.5)
    }
}

/// Le panneau des réponses, ouvert par un appui long sur « Arrêter » : les phrases prêtes, puis la zone libre (#26050).
/// Le refermer n'arrête rien et ne répond rien.
struct BringReplyPanel<Composer: View>: View {
    let name: String
    let isDark: Bool
    /// L'annonce n'est pas au-dessus : le titre redit à qui l'on répond.
    let namesPerson: Bool
    /// Pendant qu'on écrit, les phrases prêtes laissent leur place à la barre.
    var showsPhrases = true
    let onReply: (BringStopReply) -> Void
    let onClose: () -> Void
    @ViewBuilder let composer: () -> Composer

    private var items: [BringPhraseItem] {
        BringStopReply.allCases.map { BringPhrases.item($0) }
    }

    private var title: String {
        namesPerson ? BringRingWording.replyTitle(name: name) : BringRingWording.yourReply
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            HStack(spacing: MeeshySpacing.md) {
                Text(title)
                    .font(.headline)
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(showsPhrases ? 2 : 1)
                    .minimumScaleFactor(0.5)
                    .frame(maxWidth: .infinity, alignment: .leading)
                    .dynamicTypeSize(...DynamicTypeSize.accessibility2)
                    .accessibilityAddTraits(.isHeader)
                MeeshyGlassButton(systemImage: "xmark", label: BringRingWording.closeReplies, size: .s36, tone: .theme, action: onClose)
                    .keyboardShortcut(.cancelAction)
                    .accessibilityIdentifier("bring.incoming.replies.close")
            }
            if showsPhrases {
                ViewThatFits(in: .vertical) {
                    grid
                    ScrollView { grid }
                }
            }
            composer()
                .layoutPriority(1)
        }
        .padding(MeeshySpacing.lg)
        .background {
            RoundedRectangle(cornerRadius: MeeshyRadius.xxl, style: .continuous)
                .fill(MeeshyColors.backgroundPrimary(isDark: isDark))
        }
        .accessibilityElement(children: .contain)
        .accessibilityAction(.escape, onClose)
        .accessibilityIdentifier("bring.incoming.replies")
    }

    private var grid: some View {
        BringPhraseGrid(label: BringRingWording.replyTitle(name: name), items: items,
                        tint: isDark ? MeeshyColors.success : MeeshyColors.successInk) { id in
            guard let reply = BringStopReply(rawValue: id) else { return }
            onReply(reply)
        }
    }
}
