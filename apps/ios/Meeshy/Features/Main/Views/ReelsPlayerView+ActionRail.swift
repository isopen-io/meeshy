import SwiftUI
import MeeshySDK
import MeeshyUI

// =============================================================================
// Le RAIL D'ACTIONS du lecteur de réels — sorti de `ReelsPlayerView.swift` (#6693).
//
// La découpe précède l'ajout : l'hôte pesait 1 583 lignes, au-delà du plafond de
// 1 200, et le cliquet `FileSizeBudgetGuardTests` interdit d'AJOUTER à un fichier
// de la dette héritée. Le rail est ce que #6693 change — ses glyphes au repos
// prennent la teinte que la luminance du réel affiché commande — et il se tient
// seul : il observe le view-model, il ne lit rien de la page.
//
// Même motif que `ReelsPlayerView+Carousel.swift` (#4927) et `+Video.swift`
// (#4628). Les gardes qui nomment l'hôte par son NOM de fichier reçoivent ce
// fichier dans leur liste, dans le même commit.
// =============================================================================

// MARK: - Action Rail (reactive — observes the view-model so the like / bookmark
// / comment counters update the instant they change)

/// `internal` depuis la découpe #6693 : `ReelPageView`, resté dans l'hôte, le monte.
///
/// Les cellules sont celles du plein écran (`FullscreenActionButton`, #8878) en style
/// flottant : le menu « … », lui, a rejoint la barre haute (`ReelMoreOptionsMenu`).
struct ReelActionRail: View {
    @ObservedObject var viewModel: ReelsViewModel
    let reel: FeedPost
    var onComment: () -> Void
    /// « Envoyer » (#14310) : la vue d'envoi MEESHY, avec le lien de
    /// l'utilisateur. « Partager » (hors de Meeshy) vit DANS cette vue (#21306).
    var onSend: () -> Void
    /// « Citer » du choix Repost (#15869) — `nil` = absent du choix.
    var onQuote: (() -> Void)? = nil
    /// « Imager » (#16332) : la baguette fait du réel une carte image — `nil`
    /// quand le réel n'a pas de scène à rendre.
    var onImager: (() -> Void)? = nil

    @State private var reactionPalette = ReactionPaletteState()
    @State private var showRepostOptions = false
    @State private var stripRoom: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    var body: some View {
        FullscreenActionRail {
            let isLiked = viewModel.isLiked(reel.id)
            ReelRailAction(
                systemImage: isLiked ? FullscreenChromeSymbol.likeActive : FullscreenChromeSymbol.like,
                label: String(localized: "reels.action.like", defaultValue: "J'aime", bundle: .main),
                count: viewModel.likeCount(reel),
                isActive: isLiked,
                activeTint: MeeshyColors.error,
                accentHex: reel.authorColor,
                action: {
                    guard !reactionPalette.hold.consumesTap() else { return }
                    viewModel.toggleLike(reel)
                }
            )
            // Appui bref = ❤️ ; appui long = la palette. Le GESTE est ici, le
            // CADRE sur le rail entier : un overlay ancré à un bouton s'y
            // trouve comprimé et la rangée d'émojis s'ouvre vide — mesuré au
            // simulateur sur le détail d'un post, et le rail est plus étroit
            // encore.
            .reactionPaletteTrigger($reactionPalette)

            // Vues/impressions : désormais privées (auteur-only) dans la ligne meta
            // sous le nom — plus de compteur de vues public ici.

            ReelRailAction(
                systemImage: FullscreenChromeSymbol.comments,
                label: String(localized: "reels.action.comment", defaultValue: "Commenter", bundle: .main),
                count: viewModel.commentCount(reel),
                action: onComment
            )

            spreadActions
        }
        .background(
            GeometryReader { proxy in
                Color.clear.preference(
                    key: ReelStripRoomKey.self,
                    value: max(0, proxy.frame(in: .global).minX - FullscreenChromeMetrics.edgeInset)
                )
            }
        )
        .onPreferenceChange(ReelStripRoomKey.self) { stripRoom = $0 }
        // Le CADRE sur le rail ENTIER, pas sur le bouton : la rangée d'émojis
        // s'ouvre vers la GAUCHE (le rail est collé au bord droit de l'écran),
        // au niveau du cœur. Ancrée au bouton, elle s'ouvrait comprimée et
        // hors cadre — mesuré au simulateur sur le détail d'un post.
        .overlay(alignment: .topTrailing) {
            if reactionPalette.isPresented, stripRoom > 0 {
                FullscreenReactionStrip(
                    onReact: { emoji in
                        viewModel.react(reel, emoji: emoji)
                        closeReactionPalette()
                    },
                    onDismiss: closeReactionPalette
                )
                .frame(width: stripRoom)
                .fixedSize(horizontal: false, vertical: true)
                .offset(x: FullscreenChromeMetrics.reactionStripLeadingOffset)
                .transition(.scale(scale: 0.85, anchor: .trailing).combined(with: .opacity))
            }
        }
        // APRÈS l'overlay : posée dans sa fermeture, l'animation n'y verrait
        // pas l'insertion de la rangée — seulement ce qui change dedans.
        .meeshyMotion(.rise, value: reactionPalette.isPresented)
    }

    /// Après J'aime et Commenter, l'ordre des cartes du fil (`FeedPostActionsBar`,
    /// `ReelFeedCard`) : Repartager, Enregistrer, Envoyer, Imager.
    @ViewBuilder
    private var spreadActions: some View {
        // Repost append-only (pas d'un-repost) — `participated` reste vrai
        // une fois posé, comme le feed.
        let isReposted = viewModel.isReposted(reel.id)
        ReelRailAction(
            systemImage: FullscreenChromeSymbol.repost,
            label: String(localized: "feed.post.repost", defaultValue: "Repartager", bundle: .main),
            count: viewModel.repostCount(reel),
            isActive: isReposted,
            activeTint: MeeshyColors.success,
            accentHex: reel.authorColor,
            action: { showRepostOptions = true }
        )
        .modifier(RepostChoiceDialog(
            isPresented: $showRepostOptions,
            onRepost: { viewModel.repost(reel) },
            onQuote: onQuote
        ))

        let isBookmarked = viewModel.isBookmarked(reel.id)
        ReelRailAction(
            systemImage: isBookmarked ? "bookmark.fill" : "bookmark",
            label: String(localized: "reels.action.bookmark", defaultValue: "Enregistrer", bundle: .main),
            count: viewModel.bookmarkCount(reel),
            isActive: isBookmarked,
            activeTint: MeeshyColors.warning,
            accentHex: reel.authorColor,
            action: { viewModel.toggleBookmark(reel) }
        )

        ReelRailAction(
            systemImage: "paperplane.fill",
            label: String(localized: "reels.action.send", defaultValue: "Envoyer", bundle: .main),
            count: reel.shareCount,
            action: onSend
        )

        if let onImager {
            ReelRailAction(
                systemImage: FullscreenChromeSymbol.imager,
                label: MessageCardExportMenu.imageLabel,
                action: onImager
            )
        }
    }

    private func closeReactionPalette() {
        meeshyWithMotion(.rise, reduceMotion: MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)) {
            reactionPalette.isPresented = false
        }
    }
}

nonisolated struct ReelStripRoomKey: PreferenceKey {
    nonisolated static let defaultValue: CGFloat = 0
    static func reduce(value: inout CGFloat, nextValue: () -> CGFloat) {
        value = nextValue()
    }
}

// MARK: - More Options Menu (top bar)

/// Menu « … » — mêmes actions/libellés/icônes que `FeedPostCard`/`ReelFeedCard`
/// (ouvrir/copier/sauvegarder/épingler/modifier/supprimer/signaler), parité
/// du lecteur plein écran avec les cartes du feed. « Imager » et « Envoyer » sont
/// au rail, leur seul chemin : le ⋯ ne les redit pas (#21864, #25982). Monté par la barre haute du
/// lecteur (`FullscreenMoreMenu`, #8878), au bord de FIN comme dans la story.
struct ReelMoreOptionsMenu: View {
    let viewModel: ReelsViewModel
    let reel: FeedPost
    var onEdit: () -> Void
    var onOpenDetail: (() -> Void)?
    /// « Sauvegarder » est offert ssi `PostSaveRoute` a quelque chose à enregistrer
    /// (#9681) — résolu par l'hôte, qui possède le portillon de sortie.
    var canSaveMedia: Bool
    /// Flux « Enregistrer en local » sur le média du réel (coordinateur possédé
    /// par `ReelsPlayerView`, seul habilité à présenter la sheet de destination).
    var onSaveMedia: () -> Void
    /// « Ajouter au Kernel » (#26059) : le lien du réel. `nil` : l'entrée n'existe pas.
    var onKeepInKernel: (() -> Void)?
    /// Le profil d'une personne touchée dans la liste des vues.
    var onOpenViewer: (StoryViewerItem) -> Void = { _ in }

    @State private var showViewersSheet = false

    private var isOwnReel: Bool {
        guard let me = AuthManager.shared.currentUser?.id else { return false }
        return me == reel.authorId
    }

    var body: some View {
        FullscreenMoreMenu {
            entries
        }
        .accessibilityHint(String(localized: "feed.post.more_options.hint", defaultValue: "Ouvre le menu des actions", bundle: .main))
        .publicationViewersSheet(isPresented: $showViewersSheet, post: reel, onOpenProfile: onOpenViewer)
    }

    @ViewBuilder
    private var entries: some View {
        if let onOpenDetail {
            Button {
                onOpenDetail()
            } label: {
                Label(String(localized: "feed.post.open", defaultValue: "Ouvrir", bundle: .main), systemImage: "arrow.up.right.square")
            }
        }
        Button {
            UIPasteboard.general.string = reel.content
            HapticFeedback.success()
        } label: {
            Label(String(localized: "feed.post.copy_text", defaultValue: "Copier le texte", bundle: .main), systemImage: "doc.on.doc")
        }
        if TranslatableContent(post: reel).hasText {
            // La page du réel porte sa feuille de traduction : elle s'ouvre par l'adresse du contenu.
            Button {
                TranslationRequestCenter.shared.sheetContentId = reel.id
            } label: {
                Label(String(localized: "action.translate", defaultValue: "Traduire", bundle: .main), systemImage: "translate")
            }
        }
        // « Envoyer » est au rail (`reels.action.send`) : le ⋯ ne le redit pas (#25982).
        if canSaveMedia {
            Button {
                onSaveMedia()
            } label: {
                Label(String(localized: "feed.reel.save_media", defaultValue: "Sauvegarder", bundle: .main), systemImage: FullscreenChromeSymbol.save)
            }
        }
        KernelKeepMenuButton(action: onKeepInKernel)
        if CommentSettingsToggle.isOffered(authorId: reel.authorId) {
            CommentSettingsMenuItem(commentsDisabled: reel.commentsDisabled) {
                Task { await viewModel.toggleComments(reel.id) }
            }
        }
        KeepingPermissionMenuItem.offered(for: reel)
        if isOwnReel {
            Button {
                Task { await viewModel.pinPost(reel.id) }
            } label: {
                Label(String(localized: "feed.post.pin", defaultValue: "Épingler", bundle: .main), systemImage: "pin")
            }
            Button {
                onEdit()
            } label: {
                Label(String(localized: "feed.post.edit", defaultValue: "Modifier", bundle: .main), systemImage: "pencil")
            }
            PublicationDestructiveMenuItems(postId: reel.id, onDelete: { [viewModel] in
                let postId = $0
                Task { await viewModel.deletePost(postId) }
            }, onRemove: nil)
        } else {
            PublicationDestructiveMenuItems(postId: reel.id, onDelete: nil, onRemove: ContentRemovalOffer.publication(for: reel) { [viewModel] in
                await viewModel.withdrawPost($0, $1)
            } changeAudience: { [viewModel] in
                await viewModel.changeAudience($0, $1)
            }, showViewers: { showViewersSheet = true })
            Divider()
            Button(role: .destructive) {
                Task { await viewModel.reportPost(reel.id) }
            } label: {
                Label(String(localized: "feed.post.report", defaultValue: "Signaler", bundle: .main), systemImage: "exclamationmark.triangle")
            }
        }
    }
}

// MARK: - Action Button

/// La cellule du rail : l'atome flottant du plein écran, plus ce que le réel ajoute —
/// le compteur, le schéma que la luminance du réel SOUS LE GLYPHE commande
/// (#6693, #6704) et, sur un geste déjà fait, le contour et le halo de l'atome
/// (`outlineTint`) dans la couleur de l'auteur.
private struct ReelRailAction: View {
    let systemImage: String
    let label: String
    var count: Int = 0
    var isActive: Bool = false
    /// La teinte d'un état ACTIF — aimé, enregistré, republié. `nil` au repos : le
    /// glyphe prend la teinte que la part du réel SOUS LUI commande (#6693, #6704). Il
    /// était blanc d'office, et la recette l'a mesuré à 2,00:1 sur une mire cyan.
    var activeTint: Color? = nil
    /// La couleur de l'auteur : le contour d'un geste fait. Vide = aucun contour.
    var accentHex: String = ""
    let action: () -> Void

    private var caption: String { ReelRailCaption.text(count: count, label: label) }

    var body: some View {
        FullscreenActionButton(
            systemImage: systemImage,
            label: label,
            style: .floating,
            caption: caption,
            accessibilityValue: count > 0 ? LocalizedNumber.exact(count) : nil,
            isActive: isActive,
            activeTint: activeTint,
            outlineTint: isActive && !accentHex.isEmpty ? Color(hex: accentHex) : nil,
            action: action
        )
        .mediaChromeGlyph()
    }
}

/// Sous chaque bouton du rail des réels : le compte quand il y en a un, sinon
/// le nom de l'action — comme le rail de la story (#14323).
enum ReelRailCaption {
    static func text(count: Int, label: String) -> String {
        count > 0 ? CompactCountLabel.text(count) : label
    }
}
