import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// La page plein écran d'une humeur reçue (#10814), ouverte par la notification
/// « nouvelle humeur » : la bannière de l'auteur en fond total, son avatar au
/// centre, le texte de l'humeur décoré, l'emoji qui peuple la vue, et un champ
/// qui répond en privé — la réponse part en citation de l'humeur dans la
/// conversation directe avec l'auteur.
struct MoodSpotlightView: View {
    @StateObject private var viewModel: MoodSpotlightViewModel
    @Environment(\.dismiss) private var dismiss
    // iPad : posée en racine du panneau de droite, où `dismiss()` est un no-op — et la barre masquée
    // cache aussi le chevron de repli du panneau. Sans ce relais, la croix ne fermait rien.
    @Environment(\.isPresented) private var isPresented
    @Environment(\.meeshyPanelDismiss) private var panelDismiss
    private var close: PanelBackAction { .init(isPresented: isPresented, dismiss: dismiss, panelDismiss: panelDismiss) }
    @FocusState private var replyFocused: Bool
    @State private var languageGate = ComposeLanguageGate()

    init(statusId: String) {
        _viewModel = StateObject(wrappedValue: MoodSpotlightViewModel(
            statusId: statusId,
            reactionHandler: { StatusBubbleController.shared.reactionHandler }
        ))
    }

    private func askLanguageThenSend() {
        guard !languageGate.holds(text: viewModel.trimmedReply, declared: DefaultComposerLanguage.resolve(),
                                  isDeclaredByHand: false, wording: .message) else { return }
        send(in: nil)
    }

    private func send(in language: String?) {
        languageGate = ComposeLanguageGate()
        Task { await viewModel.sendReply(in: language) }
    }

    var body: some View {
        ZStack {
            MoodSpotlightBackdrop(
                bannerURL: viewModel.author?.banner,
                bannerThumbHash: viewModel.author?.bannerThumbHash,
                bannerDecor: viewModel.author?.profileDecor?.banner,
                fallbackHex: viewModel.entry?.avatarColor ?? "6366F1"
            )
            .ignoresSafeArea()

            if let entry = viewModel.entry {
                MoodEmojiRainView(emoji: entry.moodEmoji)
                    .ignoresSafeArea()
                    .id(entry.id)
            }

            centerContent
                .padding(.horizontal, 28)
                .contentShape(Rectangle())
                .onTapGesture { replyFocused = false }
        }
        .safeAreaInset(edge: .top) { header }
        .safeAreaInset(edge: .bottom) {
            VStack(spacing: MeeshySpacing.xs) {
                if viewModel.canReact {
                    MoodQuickReactionRow(
                        placed: viewModel.reactions.placed,
                        tint: .white,
                        onReact: { emoji in Task { await viewModel.react(with: emoji) } }
                    )
                    .padding(.horizontal, MeeshySpacing.md)
                }
                if viewModel.canReply {
                    MoodSpotlightReplyBar(
                        text: $viewModel.replyText,
                        authorName: viewModel.entry?.username ?? "",
                        face: MoodReplySendFace.resolve(state: viewModel.replyState, canSend: viewModel.canSend),
                        showsFailure: MoodReplySendFace.showsFailureNotice(state: viewModel.replyState),
                        focus: $replyFocused,
                        onSend: { askLanguageThenSend() }
                    )
                    .modifier(ComposeLanguageQuestionSheet(question: $languageGate.question) { send(in: $0) })
                }
            }
        }
        .navigationBarHidden(true)
        .environment(\.colorScheme, .dark)
        .task { await viewModel.load() }
        .adaptiveOnChange(of: viewModel.replyState) { _, state in
            switch state {
            case .sent:
                HapticFeedback.success()
                UIAccessibility.post(notification: .announcement, argument: MoodSpotlightReplyCopy.sent)
            case .failed:
                HapticFeedback.error()
                UIAccessibility.post(notification: .announcement, argument: MoodSpotlightReplyCopy.failed)
            case .idle, .sending:
                break
            }
        }
    }

    // MARK: - Header

    private var header: some View {
        HStack {
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "mood.spotlight.close", defaultValue: "Fermer", bundle: .main),
                size: .s36,
                tone: .deep
            ) {
                close()
            }
            .accessibilityIdentifier("mood.spotlight.close")
            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.lg)
        .padding(.top, MeeshySpacing.xs)
    }

    // MARK: - Center

    @ViewBuilder
    private var centerContent: some View {
        switch viewModel.content {
        case .loading:
            Circle()
                .fill(Color.white.opacity(0.18))
                .frame(width: MoodSpotlightCard.avatarSize, height: MoodSpotlightCard.avatarSize)
                .skeletonShimmer()
                .accessibilityLabel(String(localized: "mood.spotlight.loading", defaultValue: "Chargement de l'humeur", bundle: .main))
        case .mood(let entry):
            MoodSpotlightCard(
                entry: entry,
                avatarURL: viewModel.author?.avatar,
                avatarThumbHash: viewModel.author?.avatarThumbHash,
                ring: viewModel.author?.profileDecor?.avatarRing
            )
        case .unavailable:
            VStack(spacing: 12) {
                Text(verbatim: "🌙").font(MeeshyFont.emoji(56)).accessibilityHidden(true)
                Text(String(localized: "mood.spotlight.unavailable", defaultValue: "Cette humeur n'est plus disponible", bundle: .main))
                    .font(.headline)
                    .foregroundStyle(.white)
                    .multilineTextAlignment(.center)
            }
        }
    }
}

// MARK: - Backdrop

/// La bannière de l'auteur en fond TOTAL, voilée pour que le texte se lise ;
/// sans bannière, un dégradé tiré de la couleur de l'auteur.
private struct MoodSpotlightBackdrop: View {
    let bannerURL: String?
    let bannerThumbHash: String?
    /// La bannière de design équipée (#10946) — peinte seulement sans photo (`bannerPaint`).
    let bannerDecor: ServedProfileDecorItem?
    let fallbackHex: String

    var body: some View {
        GeometryReader { proxy in
            ZStack {
                LinearGradient(
                    colors: [Color(hex: fallbackHex), MeeshyColors.indigo950],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
                switch ProfileDecorResolver.bannerPaint(photo: bannerURL, decor: bannerDecor) {
                case .photo(let bannerURL):
                    CachedAsyncImage(url: bannerURL, thumbHash: bannerThumbHash,
                                     showsStatusOverlays: false, autoLoad: true) { Color.clear }
                        .frame(width: proxy.size.width, height: proxy.size.height)
                        .clipped()
                case .design(let design):
                    BannerDesignView(design: design, isDark: true, accentHex: fallbackHex)
                        .frame(width: proxy.size.width, height: proxy.size.height)
                        .clipped()
                case .plain:
                    EmptyView()
                }
                LinearGradient(
                    colors: [.black.opacity(0.5), .black.opacity(0.35), .black.opacity(0.7)],
                    startPoint: .top,
                    endPoint: .bottom
                )
            }
        }
        .accessibilityHidden(true)
    }
}
