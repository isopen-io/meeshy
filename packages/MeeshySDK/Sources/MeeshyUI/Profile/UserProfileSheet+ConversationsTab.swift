import SwiftUI
import MeeshySDK

// MARK: - UserProfileSheet — Conversations tab
//
// Nos conversations en commun et leur navigation. Sans conversation en commun, le bloc d'état du kit (K38) dit le vide
// et propose « Envoyer un premier message » (planche `Etat-Vide`, #18873). « Écrire » vit dans « Avec lui » et dans le
// raccourci du sélecteur : la liste ne le redouble pas. Les rangées entrent avec la cascade K26 de leur section.

extension UserProfileSheet {

    var isInteractionDisabled: Bool {
        isBlocked || isBlockedByTarget
    }

    @ViewBuilder
    var conversationsTab: some View {
        switch ProfileSharedConversationsDisplay.resolve(conversations: effectiveConversations,
                                                         isLoading: effectiveIsLoadingConversations) {
        case .loading:
            ProfileSharedConversationSkeleton()
        case .empty:
            noSharedConversation
        case .rows:
            sharedConversationRows
        }
    }

    private var noSharedConversation: some View {
        MeeshyStateBlock(
            kind: isInteractionDisabled ? .denied : .empty,
            title: isInteractionDisabled
                ? String(localized: "profile.conversations.interactionsDisabled", defaultValue: "Interactions désactivées", bundle: .module)
                : String(localized: "profile.conversations.noShared", defaultValue: "Aucune conversation en commun", bundle: .module),
            primary: firstMessageExit,
            size: .compact,
            tint: accentTint,
            systemImage: isInteractionDisabled ? "nosign" : "bubble.left.and.bubble.right"
        )
        .padding(.horizontal, MeeshySpacing.xl)
    }

    /// Nos conversations en commun, en lecture seule quand je l'ai bloqué : une grille de deux colonnes, quatre lignes
    /// au plus à l'écran, qui défile DANS son cadre au-delà de huit (#24853).
    var sharedConversationRows: some View {
        ProfileSharedConversationsGridView(conversations: effectiveConversations, access: sharedConversationAccess) { conv in
            guard let onNavigateToConversation else { return openSharedConversation(conv) }
            onNavigateToConversation(conv)
        }
        .padding(.horizontal, MeeshySpacing.xl)
    }

    var sharedConversationAccess: ProfileSharedConversationAccess {
        ProfileSharedConversationAccess.resolve(isBlockedByMe: isBlocked, isUnavailable: isBlockedByTarget)
    }

    /// La sortie du vide : écrire le premier message, sur la fiche d'un autre qu'aucun blocage ne ferme.
    private var firstMessageExit: MeeshyStateBlockAction? {
        guard !isCurrentUser, !isInteractionDisabled else { return nil }
        return MeeshyStateBlockAction(
            title: String(localized: "profile.conversations.firstMessage", defaultValue: "Envoyer un premier message", bundle: .module),
            systemImage: "paperplane"
        ) {
            openConversation()
        }
    }

    private func openSharedConversation(_ conv: MeeshyConversation) {
        dismiss()
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) {
            NotificationCenter.default.post(name: Notification.Name("navigateToConversation"), object: conv)
        }
    }
}

/// La grille de nos conversations en commun (#24853) : sa hauteur naturelle jusqu'à huit, puis un cadre de quatre
/// lignes qui défile verticalement. La première cellule mesurée donne la hauteur d'une ligne, Dynamic Type compris.
struct ProfileSharedConversationsGridView: View {
    let conversations: [MeeshyConversation]
    let access: ProfileSharedConversationAccess
    let onOpen: (MeeshyConversation) -> Void

    @State private var cellHeight: CGFloat = 0
    @ScaledMetric(relativeTo: .body) private var estimatedCellHeight: CGFloat = 60

    private static let spacing = MeeshySpacing.sm
    private let columns = Array(repeating: GridItem(.flexible(), spacing: spacing, alignment: .top),
                                count: ProfileSharedConversationsGrid.columns)

    var body: some View {
        if let height = ProfileSharedConversationsGrid.frameHeight(count: conversations.count, cellHeight: cellHeight,
                                                                   estimatedCellHeight: estimatedCellHeight, spacing: Self.spacing) {
            ScrollView(.vertical) { grid }
                .frame(height: height)
                .scrollIndicators(.visible)
                .accessibilityIdentifier("profile.sharedConversations.scroll")
        } else {
            grid
        }
    }

    private var grid: some View {
        LazyVGrid(columns: columns, spacing: Self.spacing) {
            ForEach(conversations) { conv in
                ProfileSharedConversationTile(conversation: conv, access: access, minHeight: cellHeight) { onOpen(conv) }
                    .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { measured in
                        if measured > cellHeight { cellHeight = measured }
                    }
            }
        }
    }
}

/// Ce que la place de nos conversations montre (#24850) : la silhouette tant qu'aucune lecture n'a répondu sur une liste
/// vide, le vide seulement après avoir lu, et les rangées dès qu'il y en a — du cache comme du serveur.
nonisolated enum ProfileSharedConversationsDisplay: Equatable, Sendable {
    case loading
    case empty
    case rows

    static func resolve(conversations: [MeeshyConversation], isLoading: Bool) -> ProfileSharedConversationsDisplay {
        guard conversations.isEmpty else { return .rows }
        return isLoading ? .loading : .empty
    }
}

/// La silhouette d'une rangée de conversation, muette pour le lecteur d'écran, qui entend « Chargement de la fiche ».
struct ProfileSharedConversationSkeleton: View {
    var body: some View {
        HStack(spacing: MeeshySpacing.md) {
            MeeshySkeleton(shape: .circle(diameter: 44))
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                MeeshySkeleton(shape: .line(widthRatio: 0.55))
                MeeshySkeleton(shape: .line(widthRatio: 0.35))
            }
        }
        .padding(.horizontal, MeeshySpacing.xl)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ProfileStatesCopy.loading)
    }
}

/// Une conversation en commun ; je l'ai bloqué, elle s'ouvre en lecture seule et le dit (planche `Etat-Bloque`) ;
/// introuvable ou il m'a bloqué, elle ferme. Une cellule de la grille, à la hauteur commune de sa ligne.
struct ProfileSharedConversationTile: View {
    let conversation: MeeshyConversation
    let access: ProfileSharedConversationAccess
    /// La hauteur de la plus haute cellule déjà mesurée : les deux cellules d'une ligne ont la même carte.
    let minHeight: CGFloat
    let onOpen: () -> Void
    @ResolvedThemePalette private var theme

    var body: some View {
        Button {
            guard access != .closed else { return }
            onOpen()
        } label: {
            HStack(spacing: MeeshySpacing.sm) {
                MeeshyAvatar(
                    name: conversation.name,
                    context: .userListItem,
                    accentColor: conversation.accentColor,
                    avatarURL: conversation.avatar ?? conversation.participantAvatarURL
                )
                .overlay { ConversationPeekOverlay(conversationId: conversation.id, avatarSize: AvatarContext.userListItem.size) }
                VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                    Text(conversation.name)
                        .meeshyScaledFont(MeeshyFont.labelSize, weight: .medium)
                        .foregroundStyle(theme.textPrimary)
                        .lineLimit(2)
                        .multilineTextAlignment(.leading)
                    if access == .readOnly {
                        Label(ProfileStatesCopy.readOnly, systemImage: "lock")
                            .meeshyScaledFont(MeeshyFont.captionSize)
                            .foregroundStyle(theme.textMuted)
                            .lineLimit(1)
                    }
                }
                Spacer(minLength: 0)
            }
            .padding(MeeshySpacing.sm)
            .frame(maxWidth: .infinity, minHeight: max(minHeight, 44), alignment: .leading)
            .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg), tone: .theme)
            .contentShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
        }
        .buttonStyle(MeeshyPointerPlainButtonStyle(shape: .rectangle))
        .disabled(access == .closed)
        .opacity(access == .closed ? 0.35 : 1)
        .conversationPeekSpeech(conversationId: conversation.id)
    }
}
