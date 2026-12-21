import SwiftUI
import MeeshySDK
import MeeshyUI

/// **La LIGNE d'un commentaire** — extraite de `FeedCommentsSheet.swift`
/// (#6578).
///
/// Elle y vivait à la fin d'un fichier de 2 519 lignes, très au-delà du plafond
/// dur de 1 200 : le lot qui devait lui ajouter la citation d'un média ne
/// pouvait pas y écrire une ligne de plus sans extraire d'abord. Un type par
/// fichier — c'est le découpage que la directive du 2026-09-02 prescrit, et
/// `CommentRowView` est une responsabilité entière, pas une tranche.
///
/// Elle se lit en trois étages, dans l'ordre de `CommentRowAnatomy` (#24936) :
/// l'auteur et « … », puis l'heure · les drapeaux · traduire ; le texte sous
/// l'avatar ; les réactions à gauche, Répondre et la baguette à droite.

struct CommentRowView: View, Equatable {
    let comment: FeedComment
    let accentColor: String
    var isReply: Bool = false
    /// Les quatre réactions de la ligne (#24713), telles que le registre les rend.
    var reactions: CommentReactionTally = .empty
    let onReply: () -> Void
    /// Bascule la réaction portée par cet emoji.
    var onReact: ((String) -> Void)? = nil
    /// Supprime ce commentaire. Fourni (non-nil) UNIQUEMENT quand l'utilisateur
    /// courant est l'auteur — le parent décide de l'éligibilité. `nil` ⇒ l'item
    /// « Supprimer » n'apparaît pas dans le menu « … ».
    var onDeleteComment: (() -> Void)? = nil
    /// #11151 — retire le commentaire d'un AUTRE (modération) : fourni par le
    /// parent quand la loi l'autorise, reçoit le motif.
    var onRemoveComment: ((String) -> Void)? = nil
    /// Édite ce commentaire (contenu + effets). Fourni UNIQUEMENT quand
    /// l'utilisateur courant est l'auteur — même règle que la suppression.
    var onEditComment: (() -> Void)? = nil
    /// Les commentaires de la publication sont fermés : « Modifier » quitte le
    /// menu, le like et le signalement restent (#16930).
    var commentsClosed: Bool = false
    /// Demande la traduction du commentaire vers une langue choisie dans la
    /// feuille des traductions (Prisme « Exploration », #24936). Le résultat
    /// arrive via `comment:translation-updated`.
    var onRequestTranslation: ((String) -> Void)? = nil
    /// Affiche le bouton « Voir » (charger/afficher les réponses) à côté de
    /// « Répondre ». Calculé par le parent (`ThreadedCommentSection`) : vrai
    /// seulement s'il reste des réponses non révélées. Ignoré pour une réponse.
    var showSeeReplies: Bool = false
    /// Déclenché par « Voir » : déplie le thread (charge + affiche les réponses)
    /// sans avoir à répondre. Sans repli (le bouton disparaît une fois déplié).
    var onSeeReplies: (() -> Void)? = nil
    var moodEmoji: String? = nil
    var storyState: StoryRingState = .none
    /// La racine d'une réponse — « Imager » l'emporte en citation (#8709).
    var threadRoot: FeedComment? = nil
    /// Les réponses chargées d'une racine — « Imager » peut en emporter une.
    var threadReplies: [FeedComment] = []
    /// Le post commenté — « Imager » le met en tête de la carte (#9686).
    var post: FeedPost? = nil

    /// Le menu « … » — le MÊME que celui d'un commentaire de story (#8709) :
    /// Copier, Modifier, Signaler, Supprimer, Retirer (#11151), selon
    /// `CommentMenuPolicy`. « Imager » est l'icône de la rangée (#16541).
    private var moreMenu: some View {
        CommentMoreMenu(
            comment: comment,
            servedText: effectiveCommentContent,
            showOriginal: showOriginal,
            accentColor: accentColor,
            onEdit: onEditComment,
            onDelete: onDeleteComment,
            onRemove: onRemoveComment,
            commentsClosed: commentsClosed,
            glyphSize: isReply ? 12 : 14,
            glyphColor: theme.textMuted
        )
    }

    private var imagerButton: CommentImagerButton {
        CommentImagerButton(
            target: CommentImagerTarget(comment: comment, showOriginal: showOriginal, accentColor: accentColor,
                                        root: threadRoot, loadedReplies: threadReplies, post: post),
            glyphSize: isReply ? 12 : 14,
            tint: theme.textMuted
        )
    }

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.comment.id == rhs.comment.id &&
        lhs.reactions == rhs.reactions &&
        lhs.showSeeReplies == rhs.showSeeReplies &&
        // Re-render si l'éligibilité à la suppression change (ex: changement de
        // compte avec la feuille ouverte) — sinon l'item « Supprimer » reste figé.
        (lhs.onDeleteComment == nil) == (rhs.onDeleteComment == nil) &&
        (lhs.onRemoveComment == nil) == (rhs.onRemoveComment == nil) &&
        (lhs.onEditComment == nil) == (rhs.onEditComment == nil) &&
        lhs.commentsClosed == rhs.commentsClosed &&
        // #24936 — l'humeur et l'anneau de l'auteur repeignent son avatar ; la
        // présence, elle, se repeint seule sous `LivePresence`.
        lhs.moodEmoji == rhs.moodEmoji &&
        lhs.storyState == rhs.storyState &&
        lhs.comment.effectFlags == rhs.comment.effectFlags &&
        lhs.comment.authorRing == rhs.comment.authorRing &&
        lhs.comment.replies == rhs.comment.replies &&
        lhs.comment.content == rhs.comment.content &&
        lhs.comment.trackedLinkMap == rhs.comment.trackedLinkMap &&
        lhs.comment.translatedContent == rhs.comment.translatedContent &&
        lhs.comment.translations?.mapValues(\.text) == rhs.comment.translations?.mapValues(\.text) &&
        (lhs.onRequestTranslation == nil) == (rhs.onRequestTranslation == nil) &&
        // Re-render quand le média (ou son enrichissement audio : transcription /
        // variantes TTS via comment:media-updated) change.
        lhs.comment.media.map(\.id) == rhs.comment.media.map(\.id) &&
        lhs.comment.media.first?.transcription?.text == rhs.comment.media.first?.transcription?.text &&
        lhs.comment.media.first?.translatedAudios.count == rhs.comment.media.first?.translatedAudios.count &&
        // #6578 — sans cette ligne, une citation dont le média vient d'être
        // relu (vignette recadrée, légende corrigée) ne repeint JAMAIS : la
        // ligne se déclare égale à elle-même. `Equatable` sur une vue de liste
        // est une DÉCLARATION de ce qui la fait changer, pas une optimisation.
        lhs.comment.quotedMedia == rhs.comment.quotedMedia &&
        lhs.comment.stickerRef == rhs.comment.stickerRef &&
        // #8709 — l'arbre qu'« Imager » emporte : sans ces lignes, une racine
        // éditée ou une réponse arrivée laisserait le menu sur l'ancien fil.
        lhs.threadRoot?.id == rhs.threadRoot?.id &&
        lhs.threadRoot?.displayContent == rhs.threadRoot?.displayContent &&
        lhs.threadReplies.map(\.id) == rhs.threadReplies.map(\.id) &&
        lhs.post?.id == rhs.post?.id && lhs.post?.displayContent == rhs.post?.displayContent
    }

    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.meeshyMoodEmojiResolver) private var moodEmojiResolver
    @Environment(\.meeshyMoodTapResolver) private var moodTapResolver
    @State private var selectedProfileUser: ProfileSheetUser?
    @State private var showOriginal = false
    /// Lieu du commentaire ouvert plein écran (tap sur le sticker).
    @State private var rowFullscreenPlace: BubbleFullscreenPlace?
    /// La langue choisie dans la feuille des traductions ; `nil` : le Prisme.
    @State private var chosenLanguage: String?
    @State private var translationSheetOpen = false

    private var readerLanguages: [String] { ReaderPrism.resolve(for: AuthManager.shared.currentUser) }
    private var contentFont: CGFloat { isReply ? 14 : 15 }
    private var scaledContentFont: CGFloat {
        CommentTextLaw.fontSize(base: contentFont, text: effectiveCommentContent, effectFlags: comment.effectFlags)
    }
    private var authorFont: CGFloat { isReply ? 13 : 14 }

    private var effectiveCommentContent: String {
        CommentTranslationChoice.text(of: comment, chosen: chosenLanguage, showOriginal: showOriginal)
    }

    private var reactionLook: CommentReactionBar.Look {
        CommentReactionBar.Look(accentColor: accentColor, countColor: theme.textMuted, glyphSize: isReply ? 13 : 14)
    }

    /// L'icône traduire ouvre la feuille des traductions, quand le
    /// commentaire a une langue à traduire et que l'hôte sait la demander.
    private var translationOpener: (() -> Void)? {
        guard onRequestTranslation != nil, CommentTranslationChoice.offersSheet(comment) else { return nil }
        return { translationSheetOpen = true }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            ForEach(CommentRowAnatomy.tiers, id: \.self) { tier in
                switch tier {
                case .identity: identityTier
                case .body: bodyTier
                case .actions: actionTier
                }
            }
        }
        // Glisser à droite répond à CE commentaire (#8582) — racine ou réponse,
        // dans la feuille comme dans la page détail. Posé avant le padding : le
        // séparateur du bas reste en place pendant que la ligne glisse.
        .commentSwipeToReply(onReply: onReply)
        .padding(.vertical, isReply ? MeeshySpacing.xsPlus : MeeshySpacing.sm)
        .overlay(
            Group {
                if !isReply {
                    Rectangle()
                        .fill(theme.inputBorder.opacity(MeeshyOpacity.medium))
                        .frame(height: 1)
                }
            },
            alignment: .bottom
        )
        .profileCover(item: $selectedProfileUser) { user in
            UserProfileSheet(
                user: user,
                moodEmoji: moodEmojiResolver?(user.userId ?? ""),
                onMoodTap: moodTapResolver?(user.userId ?? ""),
                presenceProvider: { PresenceManager.shared.knownPresenceState(for: $0) },
                postsContent: ProfilePostsOpener.postsContent { selectedProfileUser = nil }, dependencies: .live
            )
        }
        .fullScreenCover(item: $rowFullscreenPlace) { item in
            // Même surface plein écran que la bulle et la card feed :
            // carte + « Ouvrir dans Plans » / « Itinéraire ».
            LocationPlaceMapScreen(
                latitude: item.place.latitude,
                longitude: item.place.longitude,
                placeName: item.place.name,
                address: item.place.address,
                accentColor: accentColor,
                senderName: comment.author
            ).closesForConversationOpening(.place)
        }
        .sheet(isPresented: $translationSheetOpen) {
            CommentTranslationSheet(
                comment: comment, readerLanguages: readerLanguages,
                onSelect: { language in
                    withAnimation(.easeInOut(duration: 0.2)) {
                        chosenLanguage = language
                        showOriginal = false
                    }
                },
                onRequest: { onRequestTranslation?($0) }
            )
        }
        .withStatusBubble()
    }
}

// MARK: - Les trois étages (#24936)

extension CommentRowView {

    /// L'avatar, le nom (18 caractères) et « … » tout à droite ; sous le nom,
    /// l'heure · les drapeaux · traduire.
    private var identityTier: some View {
        CommentIdentityLine(spacing: isReply ? MeeshySpacing.sm : MeeshySpacing.smPlus) {
            CommentAuthorAvatar(
                comment: comment, moodEmoji: moodEmoji, storyState: storyState,
                onViewProfile: { selectedProfileUser = .from(feedComment: comment) },
                onMoodTap: moodTapResolver?(comment.authorId)
            )
        } slot: { slot in
            switch slot {
            case .name: authorName
            case .spacer: Spacer(minLength: 0)
            case .more:
                moreMenu
                    .padding(.vertical, -CommentLine.trim(forHitSide: MeeshyControlSize.tapTarget))
                    .padding(.trailing, -MeeshySpacing.md)
            default: EmptyView()
            }
        } meta: {
            CommentMetaLine(
                comment: comment, readerLanguages: readerLanguages,
                showOriginal: $showOriginal, chosenLanguage: $chosenLanguage, metrics: .overlay,
                separatorFont: MeeshyFont.relative(MeeshyFont.smallSize), separatorColor: theme.textMuted,
                time: Text(RelativeTimeFormatter.shortString(for: comment.timestamp))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundColor(theme.textMuted)
                    .accessibilityHidden(true),
                onOpenTranslations: translationOpener
            )
        }
    }

    private var authorName: some View {
        Text(CommentRowAnatomy.displayName(comment.author))
            .font(MeeshyFont.relative(authorFont, weight: .semibold))
            .foregroundColor(Color(hex: comment.authorColor))
            .lineLimit(1)
            .onTapGesture { selectedProfileUser = .from(feedComment: comment) }
            .accessibilityAddTraits(.isButton)
            .accessibilityLabel(String(format: String(localized: "a11y.comment.author_profile", defaultValue: "Profil de %@", bundle: .main), comment.author))
            .accessibilityHint(String(localized: "a11y.comment.author_profile.hint", defaultValue: "Ouvre le profil de l'auteur", bundle: .main))
            .accessibilityAction { selectedProfileUser = .from(feedComment: comment) }
    }

    /// Sous l'avatar : le texte, la citation, les médias, le lieu. Le corps
    /// porte ses effets d'un seul tenant (#8582) — le voile d'un commentaire
    /// flouté le couvre en entier, la rangée d'actions jamais.
    private var bodyTier: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                if CommentStickerSlot<EmptyView>.showsText(effectiveCommentContent, of: comment) {
                    commentText
                }
                // La citation est le CONTEXTE de la phrase (#6578) : elle
                // précède les pièces jointes, qui en sont la suite.
                if let citation = comment.quotedMedia {
                    CommentQuotedMediaBanner(citation: citation, accentColor: accentColor)
                        .padding(.bottom, MeeshySpacing.xsPlus)
                }
                CommentStickerSlot(comment: comment) { media in
                    CommentMediaView(
                        media: media,
                        accentColor: accentColor,
                        commentId: comment.id,
                        carrierText: comment.displayContent,
                        carrierOriginalLanguage: comment.originalLanguage,
                        authorName: comment.author,
                        authorAvatarURL: comment.authorAvatarURL,
                        authorColor: comment.authorColor,
                        sentAt: comment.timestamp,
                        trackedLinks: comment.trackedLinkMap
                    )
                    .padding(.top, MeeshySpacing.xxs)
                }
            }
            .commentBody(effects: comment.effects)

            if let place = comment.location {
                FeedPostLocationSticker(place: place) {
                    rowFullscreenPlace = BubbleFullscreenPlace(place: place)
                }
                .padding(.top, MeeshySpacing.xxs)
            }

            // #9743 — un commentaire que la file a abandonné reste à l'écran, relançable.
            if CommentUnsent.isLocal(comment.id) {
                CommentUnsentBadge(commentId: comment.id, accentColor: accentColor)
            }
        }
    }

    /// `MessageTextRenderer` teinte `@mention` / `#hashtag` ; `usesRelativeFont`
    /// garde le Dynamic Type.
    private var commentText: some View {
        MessageTextRenderer.render(
            effectiveCommentContent,
            fontSize: scaledContentFont,
            color: theme.textPrimary,
            mentionColor: MeeshyColors.mentionColor(isDark: theme.mode.isDark),
            hashtagColor: MeeshyColors.hashtagColor(isDark: theme.mode.isDark),
            accentColor: Color(hex: accentColor),
            usesRelativeFont: true,
            trackedLinks: comment.trackedLinkMap
        )
        .tint(Color(hex: accentColor))
        .fixedSize(horizontal: false, vertical: true)
        .animation(.easeInOut(duration: 0.2), value: showOriginal)
        .meeshyAnimation(.easeInOut(duration: 0.2), value: chosenLanguage)
        .accessibilityLabel(String(format: String(localized: "a11y.comment.body", defaultValue: "%1$@ : %2$@", bundle: .main), RelativeTimeFormatter.shortString(for: comment.timestamp), effectiveCommentContent))
    }

    /// Les quatre réactions à gauche ; Répondre et sa légende, « Voir » quand
    /// des réponses restent cachées, puis la baguette, à droite.
    private var actionTier: some View {
        CommentActionLine(showsSeeReplies: showSeeReplies && !isReply) { slot in
            switch slot {
            case .reactions: CommentReactionBar(reactions: reactions, look: reactionLook) { onReact?($0) }
            case .reply: replyButton
            case .seeReplies: seeRepliesButton
            case .imager: imagerButton.padding(.trailing, -MeeshySpacing.md)
            default: EmptyView()
            }
        }
        .padding(.vertical, -CommentReactionBar.rowTrim)
    }

    /// Répondre à une réponse la rattache à la même racine et @mentionne son
    /// auteur ; le compteur ne concerne que la racine.
    private var replyButton: some View {
        CommentReplyButton(
            legend: String(localized: "feed.comments.reply", defaultValue: "Répondre", bundle: .main),
            count: isReply ? nil : comment.replies,
            tint: theme.textMuted,
            glyphSize: MeeshyIconSize.xs,
            action: onReply
        )
        .accessibilityInputLabels([Text(String(localized: "feed.comments.reply", defaultValue: "Répondre", bundle: .main))])
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(String(localized: "a11y.comment.reply", defaultValue: "Répondre", bundle: .main))
        .accessibilityValue(comment.replies > 0 ? PostStatAccessibility.repliesLabel(comment.replies) : "")
        .accessibilityHint(String(format: String(localized: "a11y.comment.reply.hint", defaultValue: "Répondre à %@", bundle: .main), comment.author))
    }

    private var seeRepliesButton: some View {
        Button {
            onSeeReplies?()
        } label: {
            Text(String(localized: "feed.comments.see_replies", defaultValue: "Voir", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundStyle(Color(hex: accentColor))
                .lineLimit(1)
                .fixedSize()
        }
        .frame(minHeight: 44)
        .accessibilityElement(children: .ignore)
        .accessibilityAddTraits(.isButton)
        .accessibilityLabel(comment.replies > 0
            ? String(localized: "a11y.comment.show_replies", defaultValue: "Voir \(comment.replies) réponses", bundle: .main)
            : String(localized: "feed.comments.see_replies", defaultValue: "Voir", bundle: .main))
    }
}
