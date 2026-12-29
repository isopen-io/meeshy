import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Header Overlay
// Extracted into a dedicated View struct so the deeply-nested collapsible
// header no longer composes into ConversationListView.body's type. That
// monolithic type was the root cause of a Swift type-metadata instantiation
// crash at launch on low-memory devices (iPhone XR / iOS 17.6).
struct ConversationListHeaderOverlay: View {
    /// SEUL abonné au relay d'offset : chaque tick de scroll re-rend ce
    /// header (voulu — il collapse en suivant le doigt) et RIEN d'autre.
    /// L'ancien `let scrollOffset: CGFloat` forçait le parent à porter
    /// l'offset dans un @State et ré-exécutait tout son body (~99 rows
    /// reconstruites + diff Equatable) à ~120 Hz pendant le scroll.
    @ObservedObject var scrollRelay: ScrollOffsetRelay
    /// « Chats protégés » ouverts : l'en-tête dit leur nom et ne garde que leur roue dentée (#26798).
    @ObservedObject var shelfModel: ConversationShelfModel
    let iPadFeedAction: (() -> Void)?
    let iPadNotificationCount: Int
    let onNotificationsTap: (() -> Void)?
    let onSettingsTap: (() -> Void)?
    let onNewConversation: (() -> Void)?
    @Binding var showShareLinkSheet: Bool
    /// La bande compacte de stories, posée dans sa rangée SOUS la barre une
    /// fois la liste défilée (#24573) : le titre « Chats » et ses boutons
    /// restent en place, c'est le rail qui se réduit. Reçoit l'offset de
    /// défilement vivant depuis la passe de rendu de ce header.
    var pinnedBand: ((CGFloat) -> AnyView)? = nil
    /// La carte des amis et des proches (#21316) : la carte UNIFIÉE (#21326), côté amis, que la racine présente —
    /// elle seule décide, par `UnifiedMapPeopleDoor`, s'il faut encore l'écran d'avant.
    @Environment(\.routerCommands) private var routerCommands

    private var theme: ThemeManager { ThemeManager.shared }
    private var showsProtected: Bool { shelfModel.scope.showsProtected }
    private var title: String { showsProtected ? ConversationShelfCopy.protected : "Chats" }

    var body: some View {
        CollapsibleHeader(
            title: title,
            scrollOffset: scrollRelay.offset,
            showBackButton: false,
            titleColor: theme.textPrimary,
            backArrowColor: MeeshyColors.indigo500,
            backgroundColor: theme.backgroundPrimary,
            leading: {
                if let iPadFeedAction {
                    Button {
                        iPadFeedAction()
                    } label: {
                        HStack(spacing: MeeshySpacing.xs) {
                            Image(systemName: "square.stack.fill")
                                .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .semibold))
                                .accessibilityHidden(true)
                            Text(String(localized: "conversation.list.feed", defaultValue: "Flux", bundle: .main))
                                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        }
                        .foregroundStyle(
                            LinearGradient(colors: [MeeshyColors.indigo500, MeeshyColors.indigo700], startPoint: .leading, endPoint: .trailing)
                        )
                        .padding(.horizontal, MeeshySpacing.smPlus)
                        .padding(.vertical, MeeshySpacing.xs)
                        .meeshyGlass(in: Capsule(), tone: .theme, isInteractive: true)
                        .meeshyTouchMargin(vertical: MeeshyTapTarget.margin(forVisualSide: FeedChipMetrics.drawnHeight))
                    }
                    .buttonStyle(PressableButtonStyle())
                }
            },
            titleView: {
                Text(verbatim: title)
                    .font(MeeshyFont.relative(MeeshyFont.displaySize, weight: .bold, design: .rounded))
                    .foregroundStyle(
                        LinearGradient(colors: [MeeshyColors.indigo500, MeeshyColors.indigo700], startPoint: .leading, endPoint: .trailing)
                    )
                    // Volet latéral iPad : chip Feed + 4 actions laissent ~110 pt
                    // au titre, qui tronquait en « Mee. » — rétrécir plutôt.
                    .lineLimit(1)
                    .minimumScaleFactor(0.55)
                    .accessibilityAddTraits(.isHeader)
            },
            trailing: {
                if showsProtected {
                    ProtectedChatsSettingsButton()
                } else {
                    fittingActions
                }
                // Les actions de cet en-tête ne s'effacent JAMAIS au
                // défilement (#24573, directive porteur) : la
                // barre « Chats » et ses boutons restent visibles et
                // touchables, c'est le rail de stories qui se réduit.
            },
            // Adapte la closure paramétrée à la fente sans argument du
            // CollapsibleHeader : l'offset capturé ici est celui du rendu
            // courant du header (seul abonné au relay), donc toujours frais.
            accessory: pinnedBand.map { build in
                let offset = scrollRelay.offset
                return { build(offset) }
            }
        )
    }

    /// Volet gauche iPad étroit (Split View, petite fenêtre Stage Manager,
    /// colonne à 30 %) : la rangée d'actions débordait de la colonne. Elle se
    /// resserre avant de déborder. Un membre à elle seule : la feuille de la
    /// roue dentée ne se construit pas à côté des candidats d'un `ViewThatFits`.
    private var fittingActions: some View {
        ViewThatFits(in: .horizontal) {
            headerActions(spacing: MeeshySpacing.md, onFriendsMap: openFriendsMap)
            headerActions(spacing: MeeshySpacing.xs, onFriendsMap: openFriendsMap)
            headerActions(spacing: MeeshySpacing.xs, onFriendsMap: openFriendsMap, secondaryChrome: .plain)
        }
    }

    private func openFriendsMap() {
        routerCommands.presentUnifiedMap(.chats)
    }
}

/// #21692 — la puce « Flux » du volet iPad : verre du kit, et une marge
/// verticale invisible qui porte sa cible à 44 pt sans élargir l'en-tête.
nonisolated enum FeedChipMetrics {
    static let drawnHeight: CGFloat = MeeshyFont.subheadSize * 1.25 + 2 * MeeshySpacing.xs
}
