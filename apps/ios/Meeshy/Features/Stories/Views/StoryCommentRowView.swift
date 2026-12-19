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
// - Background tinted with the author's accent color (mirrors post comment cards).
// - Header pair of language flags lets the viewer toggle between original and
//   prisme-translated content without leaving the overlay.
// - Heart reaction + Reply CTAs sit below the text in their own action row.
struct StoryCommentRowView: View, Equatable {
    let comment: FeedComment
    let readerLanguages: [String]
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
    /// Lieu du commentaire ouvert plein écran (tap sur le sticker).
    @State private var rowFullscreenPlace: BubbleFullscreenPlace?
    /// Édition en place (#8709) : le texte remplace la ligne le temps de la saisie.
    @State private var isEditing = false
    @State private var draft = ""
    @FocusState private var editorFocused: Bool

    static func == (lhs: Self, rhs: Self) -> Bool {
        lhs.comment.id == rhs.comment.id &&
        lhs.reactions == rhs.reactions &&
        lhs.comment.effectFlags == rhs.comment.effectFlags &&
        lhs.comment.content == rhs.comment.content &&
        lhs.comment.trackedLinkMap == rhs.comment.trackedLinkMap &&
        lhs.comment.translatedContent == rhs.comment.translatedContent &&
        lhs.comment.media.first?.id == rhs.comment.media.first?.id &&
        lhs.comment.media.first?.transcription?.text == rhs.comment.media.first?.transcription?.text &&
        lhs.comment.media.first?.translatedAudios.count == rhs.comment.media.first?.translatedAudios.count &&
        lhs.comment.stickerRef == rhs.comment.stickerRef &&
        lhs.readerLanguages == rhs.readerLanguages &&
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
    @State private var showOriginal: Bool = false

    private var displayContent: String { comment.shownText(showOriginal: showOriginal) }

    private var bubbleColor: Color { Color(hex: comment.authorColor) }

    /// Flat row sans box : sliver vertical coloré à gauche (identité auteur)
    /// + avatar + VStack {header, contenu, actions}. Pas de RoundedRectangle
    /// background, pas de strokeBorder — les rows sont séparées par un
    /// `Divider()` côté `StoryCommentsOverlayView.commentsList`
    /// (user spec 2026-05-28 : « les commentaires ne doivent pas être dans
    /// des box mais alignés et séparés par des ---- uniquement »).
    var body: some View {
        HStack(alignment: .top, spacing: MeeshySpacing.sm) {
            // Sliver vertical d'accent : identité couleur de l'auteur,
            /// extrait du background pour ne pas avoir à wrapper la row.
            Capsule(style: .continuous)
                .fill(bubbleColor)
                .frame(width: 3)
                .shadow(color: .black.opacity(MeeshyOpacity.medium), radius: 3)
                .padding(.vertical, MeeshySpacing.xxs)

            avatar

            VStack(alignment: .leading, spacing: MeeshySpacing.xxs) {
                headerRow
                // Le CORPS — texte + média — porte les effets du commentaire, voile
                // du flou compris (#8582), comme dans la feuille et le fil.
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
                    // Le sticker (#23513), puis le média unique du commentaire — inline + plein
                    // écran, identique aux autres surfaces de commentaires.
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
                // Lieu attaché au commentaire — sticker cliquable, même surface
                // plein écran que les autres rows de commentaires.
                if let place = comment.location {
                    FeedPostLocationSticker(place: place) {
                        rowFullscreenPlace = BubbleFullscreenPlace(place: place)
                    }
                    .padding(.top, MeeshySpacing.xxs)
                }
                actionRow
            }

            Spacer(minLength: 0)
        }
        // Glisser à droite répond, comme le bouton « Répondre » (#8582). Le
        // lecteur ne pagine pas sous ce geste : né dans la liste, il revient à la
        // surface défilante (`StoryReaderDragStartZone.yieldsToScrollableSurface`).
        .commentSwipeToReply(onReply: onReply)
        .padding(.vertical, MeeshySpacing.xs)
        .padding(.trailing, MeeshySpacing.md)
        .fullScreenCover(item: $rowFullscreenPlace) { item in
            LocationFullscreenView(
                latitude: item.place.latitude,
                longitude: item.place.longitude,
                placeName: item.place.name,
                address: item.place.address,
                accentColor: comment.authorColor,
                senderName: comment.author
            )
        }
    }

    private var avatar: some View {
        CachedAvatarImage(
            urlString: comment.authorAvatarURL,
            name: comment.author,
            size: MeeshyControlSize.compact,
            accentColor: comment.authorColor
        )
        .overlay(Circle().strokeBorder(bubbleColor.opacity(MeeshyOpacity.strong), lineWidth: 1))
        // Halo de séparation : l'avatar reste détaché même sur une story claire.
        .shadow(color: .black.opacity(0.4), radius: 4, y: 1)
        .accessibilityHidden(true)
    }

    private var headerRow: some View {
        let overlayColor = Self.legibleOverlayColor(for: colorScheme)
        return CommentAuthorHeader(
            comment: comment, readerLanguages: readerLanguages, showOriginal: $showOriginal,
            metrics: .overlay, spacing: MeeshySpacing.xsPlus,
            separatorFont: MeeshyFont.relative(MeeshyFont.captionSize),
            separatorColor: overlayColor.opacity(MeeshyOpacity.strong),
            time: Text(RelativeTimeFormatter.shortString(for: comment.timestamp))
                .font(MeeshyFont.relative(MeeshyFont.captionSize))
                .foregroundColor(overlayColor.opacity(MeeshyOpacity.heavy))
                .lineLimit(1)
                .fixedSize()
                .accessibilityLabel(RelativeTimeFormatter.fullString(for: comment.timestamp)),
            hugsText: true
        ) {
            Text(comment.author)
                .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                .foregroundColor(Self.legibleAuthorColor(hex: comment.authorColor))
                .lineLimit(1)
        } translationOffer: {
            EmptyView()
        }
        // Halo lisibilité (cf. StoryActionButton sidebar) — le header reste net
        // sur n'importe quel fond de story, clair comme foncé. Pas de box.
        .storyOverlayLegible(isLightText: colorScheme == .dark)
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
            .tint(textColor)
            .lineLimit(Self.maxLines)
            .multilineTextAlignment(.leading)
            .animation(.easeInOut(duration: 0.2), value: showOriginal)
            // Halo renforcé sur le corps du commentaire — c'est le texte le plus
            // long, donc le plus exposé à un fond clair/chargé. Le sens du halo
            // suit `colorScheme` : noir pour détacher un texte clair d'un fond
            // clair, blanc pour détacher un texte sombre d'un fond sombre/chargé.
            .storyOverlayLegible(strong: true, isLightText: colorScheme == .dark)
    }

    private var actionRow: some View {
        let overlayColor = Self.legibleOverlayColor(for: colorScheme)
        return HStack(spacing: MeeshySpacing.xs) {
            // La flèche seule (#18808) : le mot passait à la ligne et coupait la rangée.
            Button(action: onReply) {
                Image(systemName: "arrowshape.turn.up.left")
                    .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .semibold))
                    .foregroundColor(overlayColor.opacity(MeeshyOpacity.intense))
                    .frame(minHeight: 44)
                    .meeshyTouchMargin(horizontal: MeeshySpacing.sm)
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "story.viewer.reply", defaultValue: "Répondre", bundle: .main))

            Spacer(minLength: 0)

            // Les quatre réactions serrées (#24713) — la mienne à l'accent de
            // l'auteur ; posée sur un média, l'ombre porte la lisibilité.
            CommentReactionBar(
                reactions: reactions,
                look: CommentReactionBar.Look(
                    accentColor: comment.authorColor, countColor: overlayColor.opacity(MeeshyOpacity.intense),
                    glyphSize: 13, shadowed: true),
                onReact: onReact
            )

            HStack(spacing: -MeeshySpacing.md) {
            // « Imager » en icône seule, comme sur un commentaire de post
            // (#16541) — il a quitté le menu « … ».
            CommentImagerButton(
                target: CommentImagerTarget(comment: comment, showOriginal: showOriginal, accentColor: comment.authorColor,
                                            root: root, loadedReplies: loadedReplies, story: story),
                glyphSize: 13,
                tint: overlayColor.opacity(MeeshyOpacity.intense)
            )

            // Le menu « … » des commentaires de post, à la même place — bout
            // de la rangée d'actions (#8709) : Copier, Modifier (auteur),
            // Signaler (les autres), Retirer (la modération, #11159).
            CommentMoreMenu(
                comment: comment,
                servedText: displayContent,
                showOriginal: showOriginal,
                accentColor: comment.authorColor,
                onEdit: onCommitEdit == nil ? nil : { beginEditing() }, onRemove: onRemove, commentsClosed: commentsClosed,
                glyphSize: 13,
                glyphColor: overlayColor.opacity(MeeshyOpacity.intense)
            )
            }
            .padding(.trailing, -MeeshySpacing.md)
        }
        .padding(.vertical, -CommentReactionBar.rowTrim)
        // Halo lisibilité sur la rangée d'actions (cœur + Répondre).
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
