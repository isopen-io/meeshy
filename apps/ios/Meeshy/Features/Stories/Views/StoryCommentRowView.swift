import SwiftUI
import MeeshySDK
import MeeshyUI

// Extrait de `StoryViewerView+Content.swift` (#8582) : le fichier portait
// 3 006 lignes, et la ligne de commentaire de story devait y recevoir le glissé
// « répondre » et le voile du flou. Un type par fichier — repris MOT POUR MOT,
// avec son extension de couleurs lisibles.

// MARK: - Story Comment Row View
//
// Modern bubble-style row used by the story viewer comments overlay.
// - The author's accent sliver on the leading edge, then the tiers of
//   `CommentRowAnatomy` (#24936, #26425): author and « … », the text, the
//   translation mark, the actions.
// - « Voir en français » sits at the foot of the text and switches between
//   original and translation; a long press opens the comment's translation sheet.
struct StoryCommentRowView: View, Equatable {
    let comment: FeedComment
    /// Les quatre réactions de la ligne (#24713), telles que le registre les rend.
    let reactions: CommentReactionTally
    let onReply: () -> Void
    /// Bascule la réaction portée par cet emoji.
    let onReact: (String) -> Void
    /// La racine d'une réponse — « Imager » l'emporte en citation (#8709).
    var root: FeedComment? = nil
    /// Les réponses chargées d'une racine — « Imager » peut en emporter une.
    var loadedReplies: [FeedComment] = []
    /// La story du commentaire (#10915) : « Imager » met son visuel en HERO de la carte.
    var story: PostCommentCardStory? = nil
    /// Enregistre le texte édité EN PLACE. Fourni par le lecteur de story ;
    /// le menu ne l'offre qu'à l'auteur (`CommentMenuPolicy`).
    var onCommitEdit: ((String) -> Void)? = nil
    /// #11159 — la modération retire ce commentaire d'un autre ; reçoit le motif.
    var onRemove: ((String) -> Void)? = nil
    /// Les commentaires de la story sont fermés : « Modifier » quitte le menu (#16930).
    var commentsClosed: Bool = false
    /// La story commentée : c'est par elle que ce commentaire se traduit (#26315).
    var translationStoryId: String? = nil
    /// Ouvre la fiche de l'auteur, quand sa story n'est pas à voir (#24911).
    var onViewProfile: (() -> Void)? = nil
    /// Lieu du commentaire ouvert plein écran (tap sur le sticker).
    @State private var rowFullscreenPlace: BubbleFullscreenPlace?
    /// Édition en place (#8709) : le texte remplace la ligne le temps de la saisie.
    @State private var isEditing = false
    @State private var draft = ""
    @FocusState private var editorFocused: Bool
    @StateObject private var translation = SocialTranslation()

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.comment.id == rhs.comment.id &&
        lhs.reactions == rhs.reactions &&
        lhs.comment.effectFlags == rhs.comment.effectFlags &&
        lhs.comment.authorRing == rhs.comment.authorRing &&
        lhs.comment.content == rhs.comment.content &&
        lhs.comment.trackedLinkMap == rhs.comment.trackedLinkMap &&
        lhs.comment.translatedContent == rhs.comment.translatedContent &&
        lhs.comment.translations?.mapValues(\.text) == rhs.comment.translations?.mapValues(\.text) &&
        lhs.translationStoryId == rhs.translationStoryId &&
        (lhs.onViewProfile == nil) == (rhs.onViewProfile == nil) &&
        lhs.comment.media.first?.id == rhs.comment.media.first?.id &&
        lhs.comment.media.first?.transcription?.text == rhs.comment.media.first?.transcription?.text &&
        lhs.comment.media.first?.translatedAudios.count == rhs.comment.media.first?.translatedAudios.count &&
        lhs.comment.stickerRef == rhs.comment.stickerRef &&
        // #8709 — le menu « … » : l'éligibilité à l'édition et l'arbre
        // qu'« Imager » emporte font partie de ce que la ligne montre.
        (lhs.onCommitEdit == nil) == (rhs.onCommitEdit == nil) &&
        (lhs.onRemove == nil) == (rhs.onRemove == nil) &&
        lhs.commentsClosed == rhs.commentsClosed &&
        lhs.root?.id == rhs.root?.id &&
        lhs.root?.displayContent == rhs.root?.displayContent &&
        lhs.loadedReplies.map(\.id) == rhs.loadedReplies.map(\.id) &&
        lhs.story?.id == rhs.story?.id
    }

    /// Posé par le viewer sur l'overlay (`readerChromeScheme`, cf.
    /// `StoryViewerView+Canvas.swift`) — suit la luminance du FOND de la story,
    /// pas le thème de l'app. Pilote `legibleOverlayColor` ci-dessous.
    @Environment(\.colorScheme) private var colorScheme
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    @Environment(\.meeshyMoodEmojiResolver) private var moodEmojiResolver
    @Environment(\.meeshyStoryRingResolver) private var storyRingResolver
    @Environment(\.meeshyMoodTapResolver) private var moodTapResolver

    private var displayContent: String {
        translatable.map { translation.text(of: $0) } ?? comment.displayContent
    }

    private var translatable: TranslatableContent? {
        translationStoryId.map { TranslatableContent(comment: comment, in: .story(storyId: $0, commentId: comment.id)) }
    }

    private var readingLanguage: String? {
        (translatable.map { translation.version(of: $0) } ?? SpokenVersion(comment: comment)).language
    }

    /// La version affichée quand ce n'est pas l'original — ce qu'« Imager » emporte.
    private var servedTranslation: String? {
        guard let translatable, translation.displayedLanguage(of: translatable) != nil else { return nil }
        return displayContent
    }

    private var bubbleColor: Color { Color(hex: comment.authorColor) }

    /// Flat row sans box : le liseré coloré de l'auteur à gauche, puis les
    /// étages de `CommentRowAnatomy` (#24936, #26425) — l'auteur, le texte juste
    /// sous l'avatar à un pas du liseré, la marque de traduction au pied de ce
    /// texte, les actions. Les rows sont séparées par un `Divider()` côté
    /// `StoryCommentsOverlayView.commentsList`.
    var body: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            Capsule(style: .continuous)
                .fill(bubbleColor)
                .frame(width: 3)
                .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 3)
                .padding(.vertical, MeeshySpacing.xxs)

            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                ForEach(CommentRowAnatomy.tiers(showsTranslation: showsTranslationMark), id: \.self) { tier in
                    switch tier {
                    case .identity: headerRow
                    case .body: bodyTier
                    case .translation: translationTier
                    case .actions: actionRow
                    }
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
        // Glisser à droite répond, comme le bouton « Répondre » (#8582). Le
        // lecteur ne pagine pas sous ce geste : né dans la liste, il revient à la
        // surface défilante (`StoryReaderDragStartZone.yieldsToScrollableSurface`).
        .commentSwipeToReply(onReply: onReply)
        .padding(.vertical, MeeshySpacing.xs)
        .padding(.trailing, MeeshySpacing.md)
        .modifier(PlaceZoomCover(item: $rowFullscreenPlace, accentColor: comment.authorColor, senderName: comment.author))
        .modifier(MediaZoomScope())
        .modifier(SocialTranslated(content: translatable, translation: translation, surface: .dark))
    }

    /// Le CORPS — texte + média — porte les effets du commentaire, voile du
    /// flou compris (#8582), comme dans la feuille et le fil ; le lieu suit.
    private var bodyTier: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
            VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                if isEditing {
                    editor
                } else if CommentStickerSlot<EmptyView>.showsText(comment.displayContent, of: comment) {
                    // Un lien vers une story, un post ou un réel devient sa carte (#24744),
                    // l'adresse quittant le texte tant que la carte la représente.
                    CaptionWithContentCard(caption: displayContent, excludedPostId: story?.id,
                                           horizontalInset: 0) { shown in
                        contentText(shown)
                    }
                }
                CommentStickerSlot(comment: comment, firstMediaOnly: true) { media in
                    CommentMediaView(
                        media: media,
                        accentColor: comment.authorColor,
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
        }
    }

    /// L'avatar de l'auteur, le même que partout (#24936) : présence, humeur,
    /// cercle et anneau de stories, lus aux mêmes sources que l'en-tête du
    /// lecteur ; son ombre est la sienne, la rangée n'en ajoute pas.
    private var avatar: some View {
        CommentAuthorAvatar(
            comment: comment,
            moodEmoji: moodEmojiResolver?(comment.authorId),
            storyState: storyRingResolver?(comment.authorId) ?? .none,
            onViewProfile: onViewProfile,
            onMoodTap: moodTapResolver?(comment.authorId)
        )
    }

    private var translationOpener: (() -> Void)? {
        guard let translatable, translation.offersSheet(for: translatable) else { return nil }
        return { translation.isSheetOpen = true }
    }

    private var headerRow: some View {
        let overlayColor = Self.legibleOverlayColor(for: colorScheme)
        return CommentIdentityLine(spacing: MeeshySpacing.sm) {
            avatar
        } slot: { slot in
            switch slot {
            case .name:
                Text(CommentRowAnatomy.displayName(comment.author))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundColor(Self.legibleAuthorColor(hex: comment.authorColor))
                    .lineLimit(1)
                    .accessibilityLabel(comment.author)
            case .spacer: Spacer(minLength: 0)
            case .more: moreMenu(tint: overlayColor.opacity(MeeshyOpacity.intense))
            default: EmptyView()
            }
        } meta: {
            Text(RelativeTimeFormatter.shortString(for: comment.timestamp))
                .font(MeeshyFont.relative(MeeshyFont.captionSize))
                .foregroundColor(overlayColor.opacity(MeeshyOpacity.heavy))
                .lineLimit(1)
                .fixedSize()
                .accessibilityLabel(RelativeTimeFormatter.fullString(for: comment.timestamp))
        }
        // Halo lisibilité (cf. StoryActionButton sidebar) — l'en-tête reste net
        // sur n'importe quel fond de story, clair comme foncé. Pas de box.
        .storyOverlayLegible(isLightText: colorScheme == .dark)
    }

    /// Le menu « … » des commentaires de post, tout à droite de la ligne du nom
    /// (#8709, #24936) : Copier, Modifier (auteur), Signaler (les autres),
    /// Retirer (la modération, #11159).
    private func moreMenu(tint: Color) -> some View {
        CommentMoreMenu(
            comment: comment,
            servedText: displayContent,
            accentColor: comment.authorColor,
            onTranslate: translationOpener,
            onEdit: onCommitEdit == nil ? nil : { beginEditing() }, onRemove: onRemove, commentsClosed: commentsClosed,
            glyphSize: 13,
            glyphColor: tint
        )
        .padding(.vertical, -CommentLine.trim(forHitSide: MeeshyControlSize.tapTarget))
        .padding(.trailing, -MeeshySpacing.md)
    }

    /// Assez de lignes pour lire un commentaire dense sans l'ouvrir ailleurs (#24744).
    static let maxLines = 12

    private func contentText(_ text: String) -> some View {
        // La couleur suit `readerChromeScheme` (posé par le viewer sur
        // l'overlay) : blanc sur fond sombre, quasi-noir sur fond clair — un
        // blanc fixe restait illisible sur une story à dominante claire/blanche
        // le halo seul ne suffisant pas à cette extrémité.
        let textColor = Self.legibleOverlayColor(for: colorScheme)
        return MessageTextRenderer.render(
            text,
            fontSize: CommentTextLaw.fontSize(base: 13.5, text: text, effectFlags: comment.effectFlags),
            color: textColor,
            mentionColor: MeeshyColors.mentionColor(isDark: colorScheme == .dark),
            hashtagColor: MeeshyColors.hashtagColor(isDark: colorScheme == .dark),
            accentColor: textColor,
            usesRelativeFont: true,
            trackedLinks: comment.trackedLinkMap
        )
            .modifier(SpokenLanguage(readingLanguage))
            .tint(textColor)
            .lineLimit(Self.maxLines)
            .multilineTextAlignment(.leading)
            .meeshyMotion(.flip, value: translation.chosen)
            // Halo renforcé sur le corps du commentaire — c'est le texte le plus
            // long, donc le plus exposé à un fond clair/chargé. Le sens du halo
            // suit `colorScheme` : noir pour détacher un texte clair d'un fond
            // clair, blanc pour détacher un texte sombre d'un fond sombre/chargé.
            .storyOverlayLegible(strong: true, isLightText: colorScheme == .dark)
    }

    /// Pendant la modification, le texte n'est plus à l'écran : la marque n'a rien à traduire sous l'éditeur.
    private var showsTranslationMark: Bool {
        !isEditing && translation.offersMark(for: translatable)
    }

    /// « Voir en français » ou « Voir l'original », au pied du texte et avant Répondre (#26425) : l'encre et le halo
    /// du reste de la rangée ; l'appui long ouvre la feuille de traduction. Les réactions, juste dessous, ne
    /// prennent pas le toucher de son verbe.
    private var translationTier: some View {
        translatable.map {
            SocialTranslationMark(
                content: $0, translation: translation,
                tint: Self.legibleOverlayColor(for: colorScheme).opacity(MeeshyOpacity.intense),
                statusInk: Self.legibleOverlayColor(for: colorScheme)
            )
        }
        .storyOverlayLegible(isLightText: colorScheme == .dark)
        .padding(.bottom, CommentReactionBar.clearanceAbove)
    }

    /// Les quatre réactions à gauche (#24713) — la mienne à l'accent de
    /// l'auteur, l'ombre portant la lisibilité sur un média ; Répondre et sa
    /// légende, puis la baguette « Imager » (#16541), à droite (#24936).
    private var actionRow: some View {
        let tint = Self.legibleOverlayColor(for: colorScheme).opacity(MeeshyOpacity.intense)
        return CommentActionLine(showsSeeReplies: false) { slot in
            switch slot {
            case .reactions:
                CommentReactionBar(
                    reactions: reactions,
                    look: CommentReactionBar.Look(accentColor: comment.authorColor, countColor: tint,
                                                  glyphSize: 13, shadowed: true),
                    onReact: onReact
                )
            case .reply:
                CommentReplyButton(
                    legend: String(localized: "story.viewer.reply", defaultValue: "Répondre", bundle: .main),
                    count: comment.parentId == nil ? comment.replies : nil,
                    tint: tint, glyphSize: MeeshyIconSize.xxs, action: onReply
                )
                .accessibilityElement(children: .ignore)
                .accessibilityAddTraits(.isButton)
                .accessibilityLabel(String(localized: "story.viewer.reply", defaultValue: "Répondre", bundle: .main))
            case .imager:
                CommentImagerButton(
                    target: CommentImagerTarget(comment: comment.showing(servedTranslation), showOriginal: servedTranslation == nil, accentColor: comment.authorColor,
                                                root: root, loadedReplies: loadedReplies, story: story),
                    glyphSize: 13,
                    tint: tint
                )
                .padding(.trailing, -MeeshySpacing.md)
            default: EmptyView()
            }
        }
        .padding(.vertical, -CommentReactionBar.rowTrim)
        .storyOverlayLegible(isLightText: colorScheme == .dark)
    }
}

// MARK: - Édition en place (#8709)

extension StoryCommentRowView {

    private var editor: some View {
        let textColor = Self.legibleOverlayColor(for: colorScheme)
        let sendable = StoryCommentEditing.draftToSend(draft, original: comment.content) != nil
        return VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            TextField("", text: $draft, axis: .vertical)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize))
                .foregroundColor(textColor)
                .tint(textColor)
                .lineLimit(1...6)
                .focused($editorFocused)
                .padding(.horizontal, MeeshySpacing.smPlus)
                .padding(.vertical, MeeshySpacing.sm)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.sm, style: .continuous)
                        .fill(textColor.opacity(MeeshyOpacity.light))
                )
                .accessibilityLabel(String(localized: "feed.comments.editing", defaultValue: "Modification du commentaire", bundle: .main))
            HStack(spacing: MeeshySpacing.lg) {
                Button(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main)) {
                    endEditing()
                }
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .semibold))
                .foregroundColor(textColor.opacity(MeeshyOpacity.intense))
                .frame(minHeight: 44)
                Button(String(localized: "common.save", defaultValue: "Enregistrer", bundle: .main)) {
                    commitEditing()
                }
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .bold))
                .foregroundColor(textColor.opacity(sendable ? 1 : 0.4))
                .disabled(!sendable)
                .frame(minHeight: 44)
            }
            .buttonStyle(.plain)
        }
        .storyOverlayLegible(isLightText: colorScheme == .dark)
    }

    private func beginEditing() {
        draft = comment.content
        isEditing = true
        DispatchQueue.main.async { editorFocused = true }
    }

    private func endEditing() {
        editorFocused = false
        isEditing = false
    }

    private func commitEditing() {
        guard let text = StoryCommentEditing.draftToSend(draft, original: comment.content) else { return endEditing() }
        HapticFeedback.success()
        onCommitEdit?(text)
        endEditing()
    }
}

extension StoryCommentRowView {
    /// Couleur du nom d'auteur garantie lisible sur une story arbitraire.
    /// Les couleurs d'auteur très sombres (`luminance < 0.4` WCAG) sont mélangées
    /// vers le blanc pour ne jamais disparaître sur un fond foncé ; le halo gère
    /// les fonds clairs. Pure + testable (cf. StoryViewerCommentReactionTests).
    static func legibleAuthorColor(hex: String) -> Color {
        let base = Color(hex: hex)
        guard base.luminance < 0.4 else { return base }
        let ui = UIColor(base)
        var r: CGFloat = 0, g: CGFloat = 0, b: CGFloat = 0, a: CGFloat = 0
        ui.getRed(&r, green: &g, blue: &b, alpha: &a)
        let f: CGFloat = 0.55
        return Color(
            red: Double(r + (1 - r) * f),
            green: Double(g + (1 - g) * f),
            blue: Double(b + (1 - b) * f)
        )
    }

    /// Couleur du texte/icônes du corps du commentaire (contenu, séparateurs,
    /// actions) — dérivée du SCHÉMA DE COULEUR du canvas de la story
    /// (`readerChromeScheme`, posé sur l'overlay par le viewer), jamais d'un
    /// blanc fixe. Bug user 2026-08-11 : un fond de story clair/blanc rendait
    /// le texte blanc totalement illisible, le halo seul ne suffisant pas à
    /// cette extrémité. Pure + testable.
    static func legibleOverlayColor(for scheme: ColorScheme) -> Color {
        scheme == .dark ? .white : MeeshyColors.indigo950
    }
}
