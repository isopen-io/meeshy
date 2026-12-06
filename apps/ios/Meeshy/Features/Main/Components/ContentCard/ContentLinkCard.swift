import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La carte vivante d'un post, d'un réel, d'une story ou d'une humeur
/// Meeshy** (#19332) — à la place de l'aperçu générique de son lien, dans une
/// bulle ou sous le texte d'un post.
///
/// Cache d'abord : une carte déjà vue paraît à la première image ; le
/// squelette n'apparaît que sur cache vide. Un toucher ouvre le FLUX du contenu
/// (#21306 : le Feed sur ce post, les réels sur ce réel, le groupe de la story,
/// les humeurs), jamais son détail ; « Envoyer » ouvre la vue d'envoi Meeshy ;
/// l'appui long reste celui de l'hôte.
struct ContentLinkCard: View {

    /// Ce que l'hôte montrait avant la carte, quand il n'y a pas de carte.
    enum Fallback {
        /// L'aperçu générique du lien (bulle de message).
        case linkPreview
        /// Rien (texte d'un post, qui ne déplie aucun lien générique).
        case nothing
    }

    let match: ContentLinkMatch
    let accentColor: String
    let isDark: Bool
    let fallback: Fallback
    /// La langue choisie sur le message qui porte la carte (#21305) : ses
    /// drapeaux pilotent aussi la description. `nil` ⇒ le Prisme du lecteur.
    let chosenLanguage: String?

    @StateObject private var model: ContentLinkCardViewModel
    @Environment(\.routerCommands) private var router
    @State private var showsViewers = false
    @State private var sent: SharedContentWrapper?
    /// « Enregistrer » depuis la vue d'envoi : le flux unique de sauvegarde, monté
    /// sur la carte qui l'a demandé.
    @StateObject private var saver = MediaSaveCoordinator(exitGate: .open)
    /// Le Prisme du lecteur, lu une fois par carte : la scène peint ses textes
    /// dans la langue du lecteur, comme le fil (`ReaderPrism`).
    private let preferredLanguages: [String] = ReaderPrism.resolve(for: AuthManager.shared.currentUser)

    init(match: ContentLinkMatch, accentColor: String, isDark: Bool,
         fallback: Fallback = .linkPreview, excludedPostId: String? = nil, chosenLanguage: String? = nil,
         model: @autoclosure @escaping () -> ContentLinkCardViewModel? = nil) {
        self.match = match
        self.accentColor = accentColor
        self.isDark = isDark
        self.fallback = fallback
        self.chosenLanguage = chosenLanguage
        _model = StateObject(wrappedValue: model() ?? ContentLinkCardViewModel(
            target: match.target, store: ContentCardStore.shared, excludedPostId: excludedPostId
        ))
    }

    var body: some View {
        content
            .task(id: match) { await model.load() }
    }

    @ViewBuilder
    private var content: some View {
        switch model.phase {
        case .loading:
            ContentLinkCardSkeleton(isDark: isDark)
        case .card(let card):
            ContentLinkCardBody(card: card, accentColor: accentColor, isDark: isDark,
                                preferredLanguages: preferredLanguages, chosenLanguage: chosenLanguage,
                                engagement: model.engagement ?? ContentLinkCardEngagement(card: card),
                                viewsOpenViewers: ContentLinkCardViewModel.viewsOpenViewers(
                                    card: card, viewerId: AuthManager.shared.currentUser?.id,
                                    viewerRole: AuthManager.shared.currentUser?.role),
                                onOpen: open,
                                onSend: send,
                                onOpenProfile: { router.openProfileSheet(.from(idOrUsername: card.author.id)) },
                                onOpenViewers: { showsViewers = true },
                                onToggleLike: { Task { await model.toggleLike() } },
                                onToggleBookmark: { Task { await model.toggleBookmark() } })
                .equatable()
                .sheet(isPresented: $showsViewers) { viewers(of: card) }
                .modifier(MeeshySendSheet(sent: $sent, onSave: saveAction))
                .mediaSaveFlow(saver)
        case .unavailable(let kind):
            ContentLinkCardUnavailable(kind: kind, isDark: isDark)
                .equatable()
        case .fallback:
            if fallback == .linkPreview {
                LinkPreviewCard(urlString: match.url, accentColor: accentColor, isDark: isDark)
            }
        }
    }

    private func viewers(of card: ContentCard) -> some View {
        PublicationViewersSheet(
            postId: card.postId,
            viewCount: card.stats.views,
            impressionCount: nil,
            subject: card.kind == .story || card.kind == .status ? .story : .publication,
            accentColor: Color(hex: accentColor),
            moodEmoji: { _ in nil },
            moodTapHandler: { _ in nil },
            onOpenProfile: { viewer in
                showsViewers = false
                router.openProfileSheet(.from(idOrUsername: viewer.id))
            }
        )
    }

    private func open() {
        guard let flow = model.flow else { return }
        HapticFeedback.light()
        if let token = model.trackedToken {
            Task { await TrackedLinkService.shared.recordClick(token: token) }
        }
        router.openContentFlow(flow)
    }

    /// « Enregistrer » n'existe dans la vue d'envoi que pour une vidéo ou un son.
    private var saveAction: (() -> Void)? {
        guard model.carriesSavableMedia, case .card(let card) = model.phase else { return nil }
        return {
            Task {
                guard let post = await FeedFocusLoader.post(card.postId, among: []) else { return }
                _ = PostSaveAction.perform(post, coordinator: saver)
            }
        }
    }

    private func send() {
        guard let subject = model.sendSubject else { return }
        sent = SharedContentWrapper(subject: subject)
    }
}

// MARK: - Mesures (contrat § 4)

enum ContentLinkCardLayout {
    static let maxWidth: CGFloat = 280
    static let mediaMaxHeight: CGFloat = 350
    static let portraitMediaMaxHeight: CGFloat = 420
    static let skeletonMediaHeight: CGFloat = 210
    static let avatarSide: CGFloat = 20

    /// La hauteur du bloc média pour la largeur maximale de la carte, bornée
    /// (#22421, table commune aux trois clients) : 420 pour le portrait d'un
    /// réel ou d'une story, 350 sinon — un 4:5 tient en entier.
    static func mediaHeight(aspectRatio: Double) -> CGFloat {
        let maxHeight = aspectRatio <= ContentCard.portraitAspectRatio ? portraitMediaMaxHeight : mediaMaxHeight
        guard aspectRatio > 0 else { return maxHeight }
        return min(maxHeight, maxWidth / CGFloat(aspectRatio))
    }
}

// MARK: - Surface (celle de la carte de conversation)

struct ContentLinkCardSurface: ViewModifier {
    let isDark: Bool

    func body(content: Content) -> some View {
        content
            .frame(maxWidth: ContentLinkCardLayout.maxWidth, alignment: .leading)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                    .fill(isDark ? MeeshyColors.indigo950.opacity(MeeshyOpacity.strong) : Color.white.opacity(MeeshyOpacity.intense))
            )
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous)
                    .stroke(isDark ? MeeshyColors.indigo800.opacity(MeeshyOpacity.heavy) : MeeshyColors.indigo100,
                            lineWidth: MeeshyBorder.regular)
            )
            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
    }
}

// MARK: - Squelette (cache vide seulement)

struct ContentLinkCardSkeleton: View {
    let isDark: Bool

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            SkeletonShape(height: ContentLinkCardLayout.skeletonMediaHeight, cornerRadius: MeeshyRadius.xxs)
            VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
                SkeletonShape(width: 140, height: 12, cornerRadius: MeeshyRadius.xxs)
                SkeletonShape(height: 10, cornerRadius: MeeshyRadius.xxs)
            }
            .padding(MeeshySpacing.smPlus)
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .modifier(ContentLinkCardSurface(isDark: isDark))
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(ContentLinkCardCopy.loading)
    }
}

// MARK: - Contenu indisponible (404)

/// Une ligne compacte, atténuée, non cliquable — jamais le texte du lien.
struct ContentLinkCardUnavailable: View, Equatable {
    let kind: PostType?
    let isDark: Bool

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: kind?.icon ?? "link")
                .font(MeeshyFont.relative(MeeshyIconSize.sm, weight: .semibold))
                .accessibilityHidden(true)
            Text(ContentLinkCardCopy.unavailable)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .foregroundStyle(isDark ? MeeshyColors.indigo300 : MeeshyColors.neutral500)
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.smPlus)
        .frame(minHeight: MeeshyControlSize.tapTarget)
        .modifier(ContentLinkCardSurface(isDark: isDark))
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("content-link-card-unavailable")
    }
}
