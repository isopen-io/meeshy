// MARK: - Extracted from ConversationView+Composer.swift (#4105)
//
// Bandeaux affichés au-dessus du composer : réponse, édition, et leurs
// aperçus de pièce jointe.
import SwiftUI
import Combine
import PhotosUI
import AVFoundation
import MeeshySDK
import MeeshyUI

extension ConversationView {

    // MARK: - Pending Attachments Row (custom preview for UCB)
    /// La progression d'un envoi vit sur SA bulle (#14702) : le plateau ne porte que les
    /// pièces du message suivant.
    var pendingAttachmentsRow: some View {
        HStack(spacing: 0) {
            pendingAttachmentsPreview
            if composerState.isLoadingMedia {
                ProgressView()
                    .tint(Color(hex: accentColor))
                    .padding(.horizontal, MeeshySpacing.md)
            }
        }
    }

    // MARK: - Composer Reply Banner
    /// Titre du bandeau de réponse. Un mood échoé par le serveur peut avoir un
    /// `authorName` vide → libellé localisé "Humeur".
    func composerReplyTitle(_ reply: ReplyReference) -> String {
        if reply.isMe { return String(localized: "bubble.reply.you", defaultValue: "Vous", bundle: .main) }
        if !reply.authorName.isEmpty { return reply.authorName }
        if reply.moodEmoji != nil { return String(localized: "bubble.reply.mood", defaultValue: "Humeur", bundle: .main) }
        return reply.authorName
    }

    /// #9574 — la réponse en cours à un contenu qui disparaît montre ce
    /// contenu : elle se rend dans la couche sécurisée. Le message cité réel,
    /// quand il est dans la fenêtre, fait foi.
    func composerReplyBanner(_ reply: ReplyReference) -> some View {
        let quoted = viewModel.messages.first { $0.id == reply.messageId }
        let place = BubbleLocationLines.quotedPlace(of: quoted, isProtected: reply.quotedMediaIsProtected)
        return composerReplyBannerBody(reply, place: place.map { composerQuotedPlaceLines($0) })
            .captureShield(reply.quotedCapture(quotedMessage: quoted).shieldsCapture())
    }

    /// Le lieu cité tel que sa carte le nomme (#25302) : le nom trouvé est celui
    /// que la carte a déjà résolu pendant la session, jamais une nouvelle demande.
    private func composerQuotedPlaceLines(_ place: SharedPlace) -> BubbleLocationLines.Quoted {
        let found = LocationPlaceNamer.knownName(at: BubbleLocationLines.point(of: place), precision: .exact)
        return BubbleLocationLines.quoted(place, found: found)
    }

    private func composerReplyBannerBody(_ reply: ReplyReference, place: BubbleLocationLines.Quoted?) -> some View {
        // Les faits du média cité — « 1024×768 · 0:42 · 1,2 Mo » —, résolus UNE
        // fois : la ligne qui les montre et l'énoncé VoiceOver les partagent.
        // `nil` pour un média protégé (règle partagée, site unique).
        let quotedDetails = QuotedReplyPresentation.detailsLabel(for: reply)
        let authorTint = Color(hex: reply.isMe ? accentColor : reply.authorColor)
        return HStack(spacing: 8) {
            RoundedRectangle(cornerRadius: 2)
                .fill(authorTint)
                .frame(width: 3, height: 36)
            VStack(alignment: .leading, spacing: 2) {
                if let place {
                    ComposerQuotedPlaceRow(
                        title: QuotedReplyPresentation.title(author: composerReplyTitle(reply)),
                        titleColor: authorTint,
                        place: place, accentColor: accentColor,
                        lineColor: theme.textSecondary, mutedColor: theme.textMuted)
                } else if let emoji = reply.moodEmoji {
                    composerReplyMoodLine(reply, emoji: emoji, tint: authorTint)
                } else {
                    // **Le texte part du deux-points de l'auteur** (#5103),
                    // troisième et dernière peau. Deux `Text` concaténés
                    // coulent dans le même paragraphe ; le budget de coupure
                    // est celui de la peau `composer` (2 lignes), lu à la
                    // taille de texte du lecteur.
                    HStack(alignment: .top, spacing: MeeshySpacing.xs) {
                        if let attType = reply.attachmentType {
                            Image(systemName: composerReplyAttachmentIcon(attType))
                                .font(MeeshyFont.relative(MeeshyIconSize.xxs, weight: .medium))
                                .foregroundStyle(theme.textSecondary)
                        }
                        ComposerQuotedFlow(
                            title: QuotedReplyPresentation.title(author: composerReplyTitle(reply)),
                            titleColor: authorTint,
                            preview: reply.previewText, bring: reply.quotedBring,
                            previewColor: theme.textSecondary)
                    }
                }
                // La miniature **sous l'auteur** (#5103). Elle vivait à gauche
                // du bloc au titre de l'invariance de géographie entre les
                // trois peaux (#4946) ; la directive déplace cette géographie,
                // et les trois la suivent ensemble. Elle ne se dessine JAMAIS
                // pour un média protégé — la garde vit dans
                // `composerReplyAttachmentPreview`.
                if place == nil, let attType = reply.attachmentType {
                    composerReplyAttachmentPreview(type: attType, reply: reply)
                        .quotedExtraPieces(reply)
                }
                if let details = quotedDetails {
                    Text(details)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(theme.textMuted)
                        .lineLimit(QuotedReplyPresentation.titleLineLimit)
                }
            }
            Spacer()
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "conversation.view.composer.cancel_reply", defaultValue: "Annuler la réponse", bundle: .main),
                size: .s32, tone: .theme
            ) {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                    ReplyContextCleaner(conversationId: viewModel.conversationId)
                        .clear(pendingReplyReference: &composerState.pendingReplyReference)
                }
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .fill(theme.surfaceGradient(tint: accentColor))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .stroke(theme.border(tint: accentColor, intensity: 0.3), lineWidth: 1)
                )
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(
            localized: "conversation.view.composer.reply_to",
            // « vous » etait un litteral Swift NU dans l'interpolation : la cle
            // partait bien au catalogue, et son argument restait francais dans
            // les six autres langues. `bubble.reply.you` porte deja ce mot,
            // traduit, pour la bulle de reponse — meme mot, meme cle.
            // Le SECOND argument porte l'aperçu ET les détails du média cité
            // (« Photo, 800×600 · 0:05 ») : la citation ANNONCE ce qu'elle
            // montre. La forme du catalogue reste à DEUX `%@` — en ajouter un
            // troisième ferait diverger la clé de ses sept traductions.
            defaultValue: "Réponse à \(reply.isMe ? String(localized: "bubble.reply.you", defaultValue: "Vous", bundle: .main) : reply.authorName) : \(QuotedReplyPresentation.spokenPreview(preview: place?.spoken ?? reply.previewText, details: quotedDetails))",
            bundle: .main))
    }

    /// Réponse à un mood : le titre garde sa ligne — l'aperçu d'un mood n'est
    /// pas `previewText` seul, il porte l'emoji et la date, que le flot ne
    /// saurait pas composer.
    @ViewBuilder
    private func composerReplyMoodLine(_ reply: ReplyReference, emoji: String, tint: Color) -> some View {
        Text(QuotedReplyPresentation.title(author: composerReplyTitle(reply)))
            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
            .foregroundStyle(tint)
            .lineLimit(QuotedReplyPresentation.titleLineLimit)
        HStack(spacing: MeeshySpacing.xs) {
            Text(emoji)
                .font(MeeshyFont.relative(MeeshyFont.smallSize))
            if let date = reply.storyPublishedAt {
                Text(date, style: .relative)
                    .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                    .foregroundStyle(theme.textMuted)
            }
            if !reply.previewText.isEmpty {
                Text(reply.previewText)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(QuotedReplyPresentation.previewLineLimit(for: .composer))
            }
        }
    }

    // MARK: - Edit Banner
    var composerEditBanner: some View {
        HStack(spacing: 8) {
            RoundedRectangle(cornerRadius: 2)
                .fill(MeeshyColors.warning)
                .frame(width: 3, height: 36)

            VStack(alignment: .leading, spacing: 2) {
                Text(String(localized: "conversation.view.composer.edit_message", defaultValue: "Modifier le message", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.warning)

                Text(composerState.editingOriginalContent ?? "")
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundStyle(theme.textSecondary)
                    .lineLimit(1)
            }

            Spacer()

            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "conversation.view.composer.cancel_edit", defaultValue: "Annuler la modification", bundle: .main),
                size: .s32, tone: .theme
            ) {
                cancelEdit()
            }
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.vertical, MeeshySpacing.sm)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .fill(theme.surfaceGradient(tint: MeeshyColors.warningHex))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .stroke(theme.border(tint: MeeshyColors.warningHex, intensity: 0.3), lineWidth: 1)
                )
        )
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(localized: "conversation.view.composer.editing_in_progress", defaultValue: "Modification du message en cours", bundle: .main))
    }

    /// **Le point d'entrée UNIQUE en mode édition (#4003).** Trois sites
    /// entraient en édition en écrivant `editingMessageId`/
    /// `editingOriginalContent`/`composerText.text` chacun de son côté — l'un
    /// d'eux oubliait `composerText.text`, laissant le bandeau d'édition
    /// s'afficher sur un champ VIDE. `beginEdit` sauvegarde aussi le brouillon
    /// en cours AVANT de l'écraser (`draftBeforeEdit`), restitué par
    /// `cancelEdit`/`submitEdit` — sans quoi éditer un ancien message perdait
    /// ce que l'auteur était en train de composer.
    ///
    /// Idempotent en cascade : si une édition est déjà en cours (l'auteur
    /// tape « Éditer » sur un AUTRE message sans annuler), `draftBeforeEdit`
    /// n'est PAS réécrit — il porterait alors le contenu du premier message
    /// édité au lieu du vrai brouillon d'origine.
    func beginEdit(_ message: Message) {
        composerState.beginEdit(message.id, content: message.content, language: message.originalLanguage,
                                draft: composerText.text)
        composerText.text = message.content
    }

    func submitEdit() {
        guard let messageId = composerState.editingMessageId else { return }
        let newContent = composerText.text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !newContent.isEmpty else { return }
        let language = composerState.declaredEditLanguage
        guard composerState.editSubmits(newContent) else { cancelEdit(); return }

        let id = messageId
        cancelEdit()
        Task {
            await viewModel.editMessage(messageId: id, newContent: newContent, originalLanguage: language)
        }
    }

    func cancelEdit() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            composerText.text = composerState.endEdit()
        }
    }

    func composerReplyAttachmentIcon(_ type: String) -> String {
        // Route through the SDK's canonical AttachmentKind (single
        // source of truth — see `AttachmentKind.swift`) instead of the
        // duplicated switch this method used to embed. Two-step fallback
        // so cached payloads carrying raw MIME (`"image/jpeg"`) still
        // resolve correctly until the next SDK round-trip rewrites
        // them as short kinds.
        if let exact = AttachmentKind(rawValue: type) { return exact.sfSymbolName }
        return AttachmentKind(mimeType: type).sfSymbolName
    }

    // MARK: - Rich Attachment Preview for Reply Banner

    /// L'aperçu du média cité, à gauche du bandeau de réponse.
    ///
    /// **Un média PROTÉGÉ n'a NI vignette, NI ThumbHash, NI ouverture plein
    /// écran** (#4946). Les deux autres peaux le refusaient déjà
    /// (`quotedMediaIsProtected`) ; ce bandeau, lui, affichait la vignette EN
    /// CLAIR d'une photo à vue unique et l'ouvrait en plein écran au tap — sur
    /// la surface même où l'auteur compose sa réponse, donc à chaque fois qu'il
    /// répond. La protection se lit AVANT toute vignette : c'est la première
    /// question, jamais un repli.
    ///
    /// **Le GENRE est résolu, jamais comparé à une chaîne brute.**
    /// `attachmentType` porte le MIME (« image/jpeg ») sur le chemin de rendu
    /// réel (`MessagePersistenceActor` y grave `mimeType`) et le rawValue court
    /// (« image ») sur la bulle optimiste : le `switch` littéral d'origine
    /// n'était vrai que sur la seconde, et le bandeau perdait sa vignette dès
    /// que le serveur accusait. Même défaut, même correctif que le badge play
    /// de la rangée plate.
    @ViewBuilder
    func composerReplyAttachmentPreview(type: String, reply: ReplyReference) -> some View {
        let accent = Color(hex: reply.isMe ? accentColor : reply.authorColor)
        // Le flou instantané de la miniature — `nil` pour un média protégé.
        let quotedThumbHash = QuotedReplyPresentation.thumbHash(for: reply)

        if reply.quotedMediaIsProtected {
            // Ni vignette, ni ThumbHash, ni zone tactile : le glyphe générique
            // de la ligne d'aperçu et le placeholder du texte cité disent déjà
            // ce qu'il y a à dire.
            EmptyView()
        } else if type == "location" {
            ComposerQuotedPlacePin(accentColor: accentColor)
        } else if let kind = BubbleQuotedReply.resolveAttachmentKind(type) {
            switch kind {
            case .image:
                if let thumbUrl = reply.attachmentThumbnailUrl, !thumbUrl.isEmpty {
                    ComposerQuotedMediaButton(
                        target: ComposerQuotedMediaTarget.preview(thumbUrl: thumbUrl, type: "image"),
                        onOpen: { composerState.previewMedia = $0 }
                    ) {
                        CachedAsyncImage(url: thumbUrl, targetSize: CGSize(width: 40, height: 40), thumbHash: quotedThumbHash) {
                            accent.opacity(MeeshyOpacity.medium)
                        }
                        .aspectRatio(contentMode: .fill)
                        .frame(width: MeeshyControlSize.large, height: MeeshyControlSize.large)
                        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs))
                    }
                }

            case .video:
                if let thumbUrl = reply.attachmentThumbnailUrl, !thumbUrl.isEmpty {
                    ComposerQuotedMediaButton(
                        target: ComposerQuotedMediaTarget.playback(reply: reply),
                        onOpen: { composerState.previewMedia = $0 }
                    ) {
                        ZStack {
                            CachedAsyncImage(url: thumbUrl, targetSize: CGSize(width: 40, height: 40), thumbHash: quotedThumbHash) {
                                accent.opacity(MeeshyOpacity.medium)
                            }
                            .aspectRatio(contentMode: .fill)
                            .frame(width: MeeshyControlSize.large, height: MeeshyControlSize.large)
                            .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.xs))

                            Image(systemName: "play.circle.fill")
                                // Doctrine 86i : overlay play décoratif borné par la vignette fixe 40×40 → figé + masqué.
                                .font(.system(size: 18))
                                .foregroundStyle(MeeshyColors.mediaChromeForeground, MeeshyColors.mediaChromeFill)
                                .accessibilityHidden(true)
                        }
                    }
                } else {
                    replyAttachmentFallbackBadge(icon: "video.fill", color: accent)
                }

            case .audio:
                ComposerQuotedMediaButton(
                    target: ComposerQuotedMediaTarget.playback(reply: reply),
                    onOpen: { composerState.previewMedia = $0 }
                ) {
                    replyAudioBadge(accent: accent)
                }

            case .pdf, .spreadsheet, .document, .presentation,
                 .archive, .code, .text, .other:
                // Documents, archives, code, texte, inconnu : le glyphe de
                // FAMILLE de la source de vérité partagée, jamais un `doc.fill`
                // gravé ici — un tableur cité montre son icône de tableur. Les
                // onze cas sont énumérés SANS `default` : une famille neuve
                // oblige à décider de son badge, elle ne se range pas en
                // silence sous le repli du voisin.
                replyAttachmentFallbackBadge(icon: kind.sfSymbolName, color: MeeshyColors.info)
            }
        } else {
            EmptyView()
        }
    }
    /// Le badge du son cité : une onde, jamais une vignette.
    private func replyAudioBadge(accent: Color) -> some View {
        HStack(spacing: MeeshySpacing.xs) {
            Image(systemName: "play.fill")
                // Doctrine 86i : glyphe décoratif du badge audio (waveform) → figé + masqué.
                .font(.system(size: 8, weight: .bold))
                .foregroundColor(accent.opacity(0.6))
                .accessibilityHidden(true)

            HStack(spacing: 1.5) {
                ForEach(0..<8, id: \.self) { i in
                    let h: CGFloat = [0.4, 0.7, 0.5, 1.0, 0.6, 0.9, 0.3, 0.5][i]
                    RoundedRectangle(cornerRadius: 1)
                        .fill(accent.opacity(MeeshyOpacity.medium))
                        .frame(width: 2, height: 4 + 16 * h)
                }
            }
            .frame(height: 22)
        }
        .padding(.horizontal, MeeshySpacing.xsPlus)
        .padding(.vertical, MeeshySpacing.xsPlus)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                .fill(accent.opacity(MeeshyOpacity.subtle))
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .stroke(accent.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline)
                )
        )
    }

    private func replyAttachmentFallbackBadge(icon: String, color: Color) -> some View {
        ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                .fill(color.opacity(MeeshyOpacity.subtle))
                .frame(width: MeeshyControlSize.large, height: MeeshyControlSize.large)
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .stroke(color.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline)
                )
            Image(systemName: icon)
                // Doctrine 86i : glyphe décoratif borné par le badge fixe 40×40 → figé + masqué.
                .font(.system(size: 16))
                .foregroundStyle(color.opacity(MeeshyOpacity.heavy))
                .accessibilityHidden(true)
        }
    }
}

/// **Le nom, son deux-points, puis le texte — UN seul paragraphe** (#5103),
/// pour le bandeau de réponse du composeur.
///
/// **Une VUE plutôt qu'une fonction d'extension, et c'est le budget qui le
/// décide.** La coupure par mot a besoin de la taille de texte du lecteur, et
/// `@Environment` ne s'attache qu'à une `View` — une extension de
/// `ConversationView` ne peut pas ajouter de propriété stockée. La poser sur
/// l'hôte aurait demandé de toucher `ConversationView.swift`, un fichier que
/// d'autres sessions tiennent : la vue locale rend la même chose sans franchir
/// aucune frontière.
///
/// Jumelle de `BubbleQuotedReply.quotedFlow` et `FocalQuotedReplyView.quotedFlow`.
/// **Elle n'emploie PAS `MessageTextRenderer`**, contrairement aux deux autres :
/// le bandeau rendait déjà son aperçu en `Text` nu, et lui donner les mentions
/// teintées serait un changement de rendu, pas de disposition — un autre lot.
private struct ComposerQuotedFlow: View {
    let title: String
    let titleColor: Color
    let preview: String
    let bring: BringMark?
    let previewColor: Color

    @Environment(\.dynamicTypeSize) private var dynamicTypeSize

    var body: some View {
        (Text(title)
            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
            .foregroundColor(titleColor)
         + Text(" ")
         + (BringMarkPresentation.lead(for: bring) + Text(QuotedReplyPresentation.wordTruncated(
                preview,
                maxCharacters: QuotedReplyPresentation.previewCharacterBudget(
                    for: .composer, dynamicTypeSize: dynamicTypeSize))))
            .font(MeeshyFont.relative(MeeshyFont.smallSize))
            .foregroundColor(previewColor))
        .lineLimit(QuotedReplyPresentation.previewLineLimit(for: .composer))
    }
}

/// **La citation d'une carte de position** au-dessus du champ (#25302) : le
/// repère à gauche, l'auteur puis le lieu tel que sa carte le nomme à droite.
private struct ComposerQuotedPlaceRow: View {
    let title: String
    let titleColor: Color
    let place: BubbleLocationLines.Quoted
    let accentColor: String
    let lineColor: Color
    let mutedColor: Color

    var body: some View {
        HStack(spacing: MeeshySpacing.sm) {
            ComposerQuotedPlacePin(accentColor: accentColor)
            VStack(alignment: .leading, spacing: 2) {
                Text(title)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .semibold))
                    .foregroundStyle(titleColor)
                    .lineLimit(QuotedReplyPresentation.titleLineLimit)
                Text(place.title)
                    .font(MeeshyFont.relative(MeeshyFont.smallSize))
                    .foregroundStyle(lineColor)
                    .lineLimit(1)
                if let subtitle = place.subtitle {
                    Text(subtitle)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(mutedColor)
                        .lineLimit(1)
                }
            }
        }
    }
}

/// Le repère d'un lieu cité, sur la teinte de la conversation.
struct ComposerQuotedPlacePin: View {
    let accentColor: String

    var body: some View {
        let accent = Color(hex: accentColor)
        ZStack {
            RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                .fill(LinearGradient(colors: [accent.opacity(MeeshyOpacity.light), accent.opacity(MeeshyOpacity.subtle)],
                                     startPoint: .topLeading, endPoint: .bottomTrailing))
                .frame(width: MeeshyControlSize.large, height: MeeshyControlSize.large)
                .overlay(
                    RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                        .stroke(accent.opacity(MeeshyOpacity.light), lineWidth: MeeshyBorder.hairline)
                )
            VStack(spacing: 1) {
                Image(meeshySymbol: MeeshySymbol.pin)
                    // Doctrine 86i : glyphe décoratif borné par la vignette fixe 40×40 → figé + masqué.
                    .font(.system(size: 18))
                    .foregroundStyle(accent, accent.opacity(MeeshyOpacity.light))
                    .accessibilityHidden(true)
                Circle()
                    .fill(accent.opacity(MeeshyOpacity.medium))
                    .frame(width: 6, height: 3)
                    .scaleEffect(x: 1.8, y: 1)
            }
        }
    }
}

// MARK: - Zones qui REMPLACENT le composer (sorties de ConversationView.swift, #9359)
//
// Conversation fermée, direct bloqué, Global avant 18 ans : le composer cède la
// place à une zone statique qui dit pourquoi on ne peut pas écrire.
extension ConversationView {

    /// Le composer, ou la zone de lecture seule qui le remplace. Le direct
    /// bloqué et la sélection se tranchent en amont, chez l'hôte.
    @ViewBuilder
    var composerOrReadOnlyZone: some View {
        if viewModel.isConversationClosed {
            closedConversationBanner
        } else if viewModel.writeRestriction(served: liveConversation?.viewerWriteRestriction) != nil {
            minorGlobalBanner
        } else {
            themedComposer.modifier(ConversationSuggestedRepliesLayer(viewModel: viewModel, composerText: composerText, accentColor: accentColor, isEnabled: !previewMode && anonymousSession == nil, anchorDisplayed: scrollState.isNearBottom, onInsert: { composerText.text = $0; composerText.noteSuggestion($0); requestReplyFocus(openingConversation: false) })).modifier(EndToEndPeerWithoutDeviceBannerHost(conversationId: viewModel.conversationId, accentColor: accentColor, sealer: { viewModel.endToEndSealer }, reach: .shared)).modifier(EndToEndPeerSecurityBannerHost(conversationId: viewModel.conversationId, accentColor: accentColor, sealer: { viewModel.endToEndSealer })).modifier(LiveLocationShareBannerHost(conversationId: viewModel.conversationId, accentColor: accentColor, sharer: .shared)).modifier(LiveLocationPeersHost(sessions: viewModel.activeLiveLocations, me: viewModel.currentUserId, isEndToEnd: viewModel.endToEndSealer.requiresSeal, accentColor: accentColor))
        }
    }

    // MARK: - Global avant 18 ans (#9929)

    /// Même motif que `closedConversationBanner` : une zone statique, sans
    /// action, qui dit quand l'écriture s'ouvrira. Le sablier porte l'accent de
    /// la conversation — c'est une attente, pas une faute.
    var minorGlobalBanner: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "hourglass")
                .foregroundStyle(Color(hex: accentColor))
                .accessibilityHidden(true)
            Text(String(localized: "conversation.composer.minorGlobal", bundle: .main))
                .font(.subheadline)
                .foregroundStyle(Color.secondary)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, MeeshySpacing.md + 2)
        .padding(.horizontal, MeeshySpacing.lg)
        .background { Color.clear.meeshyGlass(in: Rectangle(), tone: .theme).ignoresSafeArea(edges: .bottom) }
        .accessibilityElement(children: .combine)
        .accessibilityIdentifier("conversation.composer.minorGlobal")
    }

    // MARK: - Closed Conversation Banner

    var closedConversationBanner: some View {
        HStack(spacing: MeeshySpacing.sm) {
            Image(systemName: "lock.fill")
                .foregroundStyle(Color.secondary)
            Text(String(localized: "conversation.view.closed", bundle: .main))
                .font(.subheadline)
                .foregroundStyle(Color.secondary)
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, MeeshySpacing.md + 2)
        .background { Color.clear.meeshyGlass(in: Rectangle(), tone: .theme).ignoresSafeArea(edges: .bottom) }
    }

    // MARK: - Blocked Conversation Composer Zone

    /// Replaces the composer for a DM the user has blocked: explains they must
    /// unblock to write to and receive messages from the user, with a one-tap
    /// unblock CTA. Mirrors `closedConversationBanner`'s static-zone pattern.
    func blockedComposerZone(userId: String) -> some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "hand.raised.fill")
                    .foregroundStyle(Color.secondary)
                Text(String(localized: "conversation.composer.blocked.title", bundle: .main))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(Color.secondary)
            }
            Button {
                Task {
                    await BlockActionCoordinator.shared.unblock(userId: userId)
                    await MainActor.run { HapticFeedback.success() }
                }
            } label: {
                Text(String(localized: "conversation.composer.blocked.unblock", bundle: .main))
                    .font(.subheadline.weight(.semibold))
                    .foregroundColor(.white)
                    .padding(.horizontal, MeeshySpacing.xxl)
                    .padding(.vertical, MeeshySpacing.sm + 2)
                    .background(Capsule().fill(Color(hex: accentColor)))
            }
            .accessibilityLabel(String(localized: "conversation.composer.blocked.unblock", bundle: .main))
        }
        .frame(maxWidth: .infinity)
        .padding(.vertical, MeeshySpacing.lg)
        .padding(.horizontal, MeeshySpacing.xxl)
        .background { Color.clear.meeshyGlass(in: Rectangle(), tone: .theme).ignoresSafeArea(edges: .bottom) }
    }
}
