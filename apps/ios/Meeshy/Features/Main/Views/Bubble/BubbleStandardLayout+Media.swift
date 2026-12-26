// MARK: - BubbleStandardLayout — visual media grid, carousel + satellites
//
// Companion file to `BubbleStandardLayout.swift`. Holds the visual-media
// concerns that crowd the orchestrator body :
//
//   1. `extension BubbleStandardLayout` :
//      - `visualMediaGrid` : 1/2/3/4+ grid layout dispatcher
//      - `makeGridCell(_:overflowCount:solo:)` : cell factory
//      - `carouselView` : façade instantiating `BubbleCarouselView`
//      - `mediaWithReplyContainer(reply:)` : visual + quoted reply combo
//
//   2. Satellite structs (fileprivate / standalone) :
//      - `BubbleGridCell` : 1 grid slot (image or video)
//      - `BubbleGridImageView` (une vidéo : `ConversationVideoPoster`, #8231)
//      - `AttachmentBlurOverlayView`
//      - `BubbleCarouselView` : standalone pager, swipe between slides
//
// History : was originally `ThemedMessageBubble+Media.swift` (extension on
// `ThemedMessageBubble`). Task-14 pivot of the bubble-decompose refactor
// moved rendering into `BubbleStandardLayout` ; this file was renamed
// alongside that pivot to match what it actually extends.

import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - Visual Media Grid (extension on BubbleStandardLayout)
extension BubbleStandardLayout {

    /// **Une pièce à vue unique s'ouvre en plein écran depuis sa case**
    /// (#8009, #8310), en appelant l'hôte DIRECTEMENT.
    ///
    /// Le détour par la liaison `fullscreenAttachment` (posée, puis relayée par
    /// `adaptiveOnChange`) ne présentait rien quand l'écriture partait du voile :
    /// mesuré au simulateur, le rappel de l'hôte n'était jamais atteint. La
    /// liaison ne reste que pour l'hôte sans galerie (`onMediaTap == nil`).
    func openProtectedMedia(_ media: MessageAttachment) {
        guard let onMediaTap else {
            fullscreenAttachment = media
            return
        }
        onMediaTap(media)
    }

    /// `AnyView` à la DÉCLARATION. Le `switch items.count` à 4
    /// branches × `makeGridCell` produit un `_ConditionalContent` profond qui
    /// entrait dans le type de `BubbleStandardLayout.body` (47 niveaux). Trois
    /// `.ips` device meurent ICI, sur
    /// `com.apple.uikit.datasource.diffing` — pile de 512 Ko, pas 1 Mo.
    /// L'extraction de `BubbleGridCell` (voir `makeGridCell`) avait borné les
    /// CELLULES ; il restait à borner la GRILLE elle-même.
    var visualMediaGrid: AnyView {
        AnyView(visualMediaGridBody)
    }

    @ViewBuilder
    private var visualMediaGridBody: some View {
        let items = visualAttachments

        // Largeur en points d'une cellule moitié (cases 2 & 4) — sert à choisir
        // la variante d'image adaptée (5.2).
        let halfW = (gridMaxWidth - gridSpacing) / 2

        switch items.count {
        case 1:
            let item = items[0]
            if item.type == .video {
                // Video : the cell fills the bubble width, and the renderer's
                // own `.aspectRatio(videoAspectRatio, .fit)` drives the height
                // intrinsically from the source ratio — no cap. Portrait 9:16
                // becomes tall (≈ width × 1.78), landscape 16:9 becomes short
                // (≈ width × 0.56). Replaces the legacy hardcoded `height: 200`
                // that squashed portrait sources.
                makeGridCell(item, cellPointWidth: gridMaxWidth, solo: true)
                    .frame(width: gridMaxWidth)
            } else {
                let frame = BubbleSoloImageFrame.size(width: item.width, height: item.height, maxWidth: gridMaxWidth)
                makeGridCell(item, cellPointWidth: frame.width, solo: true).frame(width: frame.width, height: frame.height)
            }
        case 2:
            HStack(spacing: gridSpacing) {
                makeGridCell(items[0], cellPointWidth: halfW)
                makeGridCell(items[1], cellPointWidth: halfW)
            }
            .frame(width: gridMaxWidth, height: 180)
        case 3:
            let leftW = (gridMaxWidth - gridSpacing) * 0.6
            let rightW = (gridMaxWidth - gridSpacing) * 0.4
            HStack(spacing: gridSpacing) {
                makeGridCell(items[0], cellPointWidth: leftW)
                    .frame(width: leftW)
                VStack(spacing: gridSpacing) {
                    makeGridCell(items[1], cellPointWidth: rightW)
                    makeGridCell(items[2], cellPointWidth: rightW)
                }
                .frame(width: rightW)
            }
            .frame(width: gridMaxWidth, height: 240)
        default:
            let overflow = items.count - 4
            VStack(spacing: gridSpacing) {
                HStack(spacing: gridSpacing) {
                    makeGridCell(items[0], cellPointWidth: halfW)
                    makeGridCell(items[1], cellPointWidth: halfW)
                }
                HStack(spacing: gridSpacing) {
                    makeGridCell(items[2], cellPointWidth: halfW)
                    makeGridCell(items[3], cellPointWidth: halfW, overflowCount: max(0, overflow))
                }
            }
            .frame(width: gridMaxWidth, height: 240)
        }
    }

    /// Builds a `BubbleGridCell` for the given attachment.
    ///
    /// Why this exists: The previous in-extension `@ViewBuilder gridCell(...)
    /// -> some View` produced a deeply nested
    /// `_ConditionalContent<TupleView<...>, _ConditionalContent<...>>` chain
    /// (4+ branches: image vs video, overflow overlay, view-once badge,
    /// blur overlay, download badge overlay). Combined with the 4-branch
    /// `switch items.count` in `visualMediaGrid` calling `gridCell` 1-4
    /// times each, the resulting opaque `some View` type was so large that
    /// the runtime type-demangler hit its recursion limit and crashed in
    /// `swift_getTypeByMangledNameInContextImpl` -> `decodeMangledType` ->
    /// `decodeGenericArgs` (~30 levels deep) the moment a message with
    /// 2+ visual attachments rendered.
    ///
    /// Extracting the cell into a concrete `BubbleGridCell` struct collapses
    /// every call site to a single nominal type. Demangling a named struct
    /// is bounded; demangling a 4-deep `_ConditionalContent` tree per call
    /// site is not. This also lets SwiftUI cache the cell's structural
    /// identity across body re-evaluations.
    ///
    /// **Nécessaire mais PAS suffisant.** Cette
    /// extraction a borné les CELLULES ; la GRILLE, elle, restait un
    /// `@ViewBuilder` dont le `switch items.count` à 4 branches entrait en
    /// entier dans le type de `BubbleStandardLayout.body`. Trois `.ips` device
    /// sont morts ICI malgré ce correctif, sur
    /// `com.apple.uikit.datasource.diffing` — un thread à 512 Ko, la moitié du
    /// main thread. C'est l'érasure de `visualMediaGrid` à sa DÉCLARATION qui a
    /// fermé la classe (voir sa doc).
    fileprivate func makeGridCell(_ attachment: MessageAttachment, cellPointWidth: CGFloat, overflowCount: Int = 0, solo: Bool = false) -> BubbleGridCell {
        BubbleGridCell(
            attachment: attachment,
            overflowCount: overflowCount,
            solo: solo,
            contactColor: contactColor,
            allVisualAttachments: visualAttachments,
            messageId: message.id,
            messageDeliveryStatus: message.deliveryStatus,
            cellPointWidth: cellPointWidth,
            messageRevealed: blurController.isRevealed, revealedAttachmentIds: $revealedAttachmentIds,
            carouselIndex: $carouselIndex,
            showCarousel: $showCarousel,
            fullscreenAttachment: $fullscreenAttachment,
            shareURL: $shareURL,
            showShareSheet: $showShareSheet,
            onConsumeViewOnce: onConsumeViewOnce,
            onReactToAttachment: onReactToAttachment,
            onOpenProtected: openProtectedMedia
        )
    }

    // MARK: - Carousel View (inline within message, for browsing this message's media)

    @ViewBuilder
    var carouselView: some View {
        BubbleCarouselView(
            items: visualAttachments,
            carouselIndex: $carouselIndex,
            showCarousel: $showCarousel,
            fullscreenAttachment: $fullscreenAttachment,
            contactColor: contactColor,
            messageDeliveryStatus: message.deliveryStatus,
            footer: resolvedFooter().0,
            isDark: isDark,
            containerWidth: gridMaxWidth
        )
    }

    // MARK: - Media + Reply unified container (visual-only reply)

    /// Conteneur unifié pour un message reply visual-only : citation (inline)
    /// au-dessus + grille visuelle, partageant une bordure RR16 et un fond
    /// neutre. Aucune chat bubble parasite. Footer style `.overlay` épinglé
    /// bottom-trailing sur la grille, identique au visual standalone.
    /// Spec : `docs/superpowers/specs/2026-05-20-ios-reply-no-bubble-around-media-design.md` §4.5
    func mediaWithReplyContainer(reply: BubbleContent.Reply) -> AnyView {
        AnyView(mediaWithReplyContainerBody(reply: reply))
    }

    @ViewBuilder
    private func mediaWithReplyContainerBody(reply: BubbleContent.Reply) -> some View {
        let neutralBg = MeeshyColors.surfaceFill(isDark: isDark)
        let strokeColor = MeeshyColors.hairline(isDark: isDark)
        let dividerColor = MeeshyColors.hairline(isDark: isDark)

        VStack(spacing: 0) {
            BubbleQuotedReply(
                style: .inline,
                reply: reply.reference,
                parentIsMe: false,
                accentHex: contactColor,
                isDark: isDark,
                mentionDisplayNames: mentionDisplayNames,
                authorPresence: quotedAuthorPresence(reply.reference),
                onQuotedAuthorTap: onQuotedAuthorTap,
                onQuotedMediaTap: onQuotedMediaTap
            )
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(neutralBg)
            .contentShape(Rectangle())
            .modifier(OpensCard(isEnabled: reply.reference.opensQuotedTarget) { openQuotedTarget(reply) })
            .accessibilityAction(named: Text(String(localized: "a11y.main.quotedReply.open", bundle: .main))) { openQuotedTarget(reply) }

            Divider().background(dividerColor)

            visualMediaGrid
                .background(MediaTileBackdrop.color(mimeTypes: visualAttachments.map(\.mimeType)))
                .overlay(alignment: .bottomTrailing) {
                    BubbleFooter(
                        model: resolvedFooter().0,
                        actions: .none,
                        style: .overlay,
                        isDark: isDark
                    )
                    .equatable()
                    .padding(MeeshySpacing.sm)
                }
        }
        .compositingGroup()
        .clipShape(RoundedRectangle(cornerRadius: MeeshyRadius.lg))
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.lg)
                .stroke(strokeColor, lineWidth: MeeshyBorder.hairline)
        )
        .transition(.opacity.combined(with: .scale(scale: 0.98)))
    }
}

// MARK: - BubbleGridCell (concrete struct, replaces former @ViewBuilder gridCell)

/// Renders one cell of the message-bubble visual media grid.
///
/// This struct exists to break the runtime type-demangling crash that hit
/// `swift_getTypeByMangledNameInContextImpl` once a message contained two or
/// more visual attachments. The previous `@ViewBuilder gridCell(...) -> some
/// View` returned an opaque type whose mangled signature (4-branch switch
/// + 3 conditional overlays + per-call-site re-instantiation in
/// `visualMediaGrid`) overflowed the demangler's recursion limit.
///
/// A nominal struct collapses each call site to a single bounded type, which
/// the runtime can resolve in O(1) recursion depth. This also lets SwiftUI
/// preserve the cell's structural identity across `ThemedMessageBubble.body`
/// re-evaluations and skip rebuild when the bindings haven't actually changed.
fileprivate struct BubbleGridCell: View {
    let attachment: MessageAttachment
    let overflowCount: Int
    let solo: Bool
    let contactColor: String
    let allVisualAttachments: [MessageAttachment]
    let messageId: String
    let messageDeliveryStatus: Message.DeliveryStatus
    /// Largeur en points de cette cellule (par branche de `visualMediaGrid`),
    /// threadée jusqu'à `BubbleGridImageView` pour la sélection de variante (5.2).
    let cellPointWidth: CGFloat
    /// Le voile du MESSAGE est levé : la case floutée l'est avec lui, un seul geste (#8537).
    let messageRevealed: Bool

    @Binding var revealedAttachmentIds: Set<String>
    @Binding var carouselIndex: Int
    @Binding var showCarousel: Bool
    @Binding var fullscreenAttachment: MessageAttachment?
    @Binding var shareURL: URL?
    @Binding var showShareSheet: Bool

    /// Forwarded from ThemedMessageBubble — fired when the user reveals a
    /// view-once attachment. The closure consumes the view-once entitlement
    /// on the gateway and then calls back with the success flag.
    let onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)?

    /// BUG2 A' — émis quand l'utilisateur pose un emoji sur CETTE image
    /// (`attachmentId`, `emoji`). nil = pas de réaction par-image (ex : image solo).
    let onReactToAttachment: ((String, String) -> Void)?

    /// #8310 — le plein écran d'une pièce cachée, ouvert par l'HÔTE en direct
    /// (`openProtectedMedia`), comme depuis le voile de la bulle. La cellule
    /// écrivait la liaison `fullscreenAttachment`, le détour que #8009 a mesuré
    /// mort : le toucher sur une case protégée n'ouvrait rien.
    let onOpenProtected: (MessageAttachment) -> Void

    @State private var showReactionPicker = false
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    /// L'image affichée par la case est ARRIVÉE (`onFullImageLoaded`) : le
    /// badge « télécharger » se tait, elle est sur l'appareil (#10370).
    @State private var displayedImageLanded = false
    @Environment(\.displayScale) private var displayScale: CGFloat

    /// Une pièce seule a les coins de la bulle ; une case de grille, les siens.
    private var zoomRadius: CGFloat { solo ? MeeshyRadius.lg : MeeshyRadius.sm }

    private var attachmentIsProtected: Bool {
        attachment.declaresViewOnce || attachment.declaresBlur
    }

    /// Réaction par-image active seulement en grille multi-images (`!solo`), sur
    /// image non protégée, avec callback câblé. L'image solo garde la réaction
    /// message-level ; les protégées gardent le long-press de révélation.
    ///
    /// **La conjonction a quitté ce `body` pour `AttachmentReactionOffer`**
    /// (#6084) : le plein écran pose désormais la MÊME question sur la MÊME
    /// pièce, et une condition enfouie dans une vue n'est interrogeable par
    /// aucun témoin — c'est ce qui a laissé le plein écran sans barre sans que
    /// rien ne rougisse. Le verdict de la grille est inchangé à une chose près,
    /// qui est un resserrement : la loi lit `ComposableAttachment.isProtected`,
    /// donc une pièce CHIFFRÉE n'offre plus de réaction par-image — le prédicat
    /// local ci-dessus, qui gouverne encore le RENDU (révélation d'une vidéo
    /// protégée), ne connaît que la vue unique et le flou.
    private var canReactPerImage: Bool {
        AttachmentReactionOffer.offersReaction(surface: .bubbleGrid(isSolo: solo),
                                               attachment: attachment,
                                               hasHandler: onReactToAttachment != nil)
    }

    /// La MÊME loi que la case du Fil : la révélation du message lève le flou, jamais une vue unique.
    private var isRevealed: Bool {
        FocalMediaProtection.state(for: attachment,
                                   isRevealed: revealedAttachmentIds.contains(attachment.id),
                                   messageRevealed: messageRevealed) == .none
    }

    /// #4984 — une pièce encore voilée ne joue rien et ne dit pas qu'elle bouge.
    private var animationMimeType: String {
        attachmentIsProtected && !isRevealed ? "" : attachment.mimeType
    }

    /// Une vidéo lisible a son corps à elle : un lecteur inline à trois
    /// contrôles (#8231). La tuile de débordement (« +N », dont le toucher
    /// ouvre le carrousel) et la pièce protégée gardent le corps commun, où la
    /// vidéo n'est qu'un poster — sans bouton lecture sur le « +N » (#11586).
    var body: some View {
        Group {
            if attachment.type == .video, videoPresentation.hostsPlayer {
                videoBody
            } else {
                standardBody
            }
        }
    }

    /// #11586 — la MÊME loi que la case du Fil.
    private var videoPresentation: MediaTileVideoPresentation {
        MediaTileVideoPresentation.resolve(overflowCount: overflowCount,
                                           isHiddenByProtection: attachmentIsProtected && !isRevealed)
    }

    /// Image, poster vidéo (débordement, pièce protégée) : toucher = plein
    /// écran, DownloadBadge centré pour l'image seule.
    private var standardBody: some View {
        ZStack {
            MediaTileBackdrop.color(mimeType: attachment.mimeType)
            mediaLayer
            overflowOverlay
            blurOverlay
            viewCountBadge
        }
        .clipped()
        .contentShape(Rectangle())
        .modifier(GridTileSpeech(label: spokenTile, speaks: !(attachmentIsProtected && !isRevealed)))
        // #4020 — le double tap ouvre le sélecteur de réaction de CETTE pièce.
        // Depuis #9907, c'est le SEUL geste de la tuile qui y mène directement :
        // l'appui long ouvre l'aperçu de la pièce, dont le menu réagit aussi.
        //
        // **Déclaré AVANT le simple tap**, ce qui est la seule façon pour
        // SwiftUI d'arbitrer les deux. Le coût est mesuré et assumé : le
        // simple tap (plein écran) attend désormais la fenêtre de
        // désambiguïsation d'iOS — ~250 ms — avant de partir. C'est le prix de
        // la coexistence que l'issue demande explicitement, et le même que
        // paie Messages sur ses propres photos. Si le porteur juge ce délai
        // trop cher devant l'ouverture d'un média, c'est CE modificateur qu'on
        // retire — le geste de la bulle, lui, ne coûte rien.
        .modifier(QuickReactionDoubleTap(isEnabled: canReactPerImage, piece: offersPiecePreview ? attachment.id : nil) {
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { showReactionPicker = true }
        })
        // #25231 — la vignette rebondit, puis ouvre : le toucher franc vit DANS la pression posée après les
        // pastilles, qui s'enfoncent avec elle.
        .modifier(CardFrankTap(onOpen: handleTap))
        .accessibilityAction(named: Text(String(localized: "a11y.post.media.open.hint", bundle: .main))) { handleTap() }
        .overlay(alignment: downloadPlacement.alignment) { downloadBadgeOverlay }
        .overlay(alignment: uploadAlignment) { uploadBadgeOverlay }
        .overlay(alignment: .bottomLeading) { reactionsBadge }
        .overlay(alignment: .topLeading) { inPhoneMark }
        .modifier(ElasticPress())
        // #9907 — l'appui long n'ouvre plus le sélecteur : il ouvre l'aperçu
        // de CETTE pièce, dont le menu porte la réaction. Le double tap
        // ci-dessus reste le chemin court vers le sélecteur.
        .modifier(MessagePieceLongPress(attachmentId: attachment.id, enabled: !ComposableAttachment.isProtected(attachment), alone: solo))
        .modifier(PieceSpotlightRing(attachmentId: attachment.id, accentHex: contactColor))
        .modifier(MediaZoomAnchor(id: MediaZoomLaw.id(.conversation, attachment.id), cornerRadius: zoomRadius))
        .overlay {
            AttachmentReactionPickerOverlay(isPresented: $showReactionPicker) { emoji in
                onReactToAttachment?(attachment.id, emoji)
            }
        }
    }

    /// **L'appui long ouvre l'aperçu de la pièce** (#9907) — dans un LOT
    /// seulement, et jamais sur une pièce protégée : la pression d'une pièce
    /// seule ou cachée reste à la bulle, qui montre le message entier.
    private var offersPiecePreview: Bool {
        !solo && !ComposableAttachment.isProtected(attachment)
    }

    /// BUG2 A' — pastille des réactions par-image (emojis + total) en coin bas-gauche
    /// (le download badge occupe le bas-droite, le viewCount le haut-droite).
    ///
    /// **Le dessin a quitté ce site pour `AttachmentReactionBadge`** (#6789) :
    /// le plein écran devait montrer la MÊME pastille, et la recopier aurait
    /// donné deux règles qui se ressemblent jusqu'au jour où l'une bouge. La
    /// première divergence aurait été le renfort « j'ai réagi », que ce site a
    /// mis un lot entier à gagner.
    @ViewBuilder private var reactionsBadge: some View {
        if let modèle = AttachmentReactionBadgeModel.make(
            summary: attachment.reactionSummary,
            currentUserReactions: attachment.currentUserReactions) {
            AttachmentReactionBadge(model: modèle, accent: Color(hex: contactColor))
                .padding(MeeshySpacing.xs)
        }
    }

    /// **Lecture inline à trois contrôles : son, lecture/pause, plein écran**
    /// (#8231). Le bouton lecture joue DANS la bulle;
    /// toucher la vidéo ailleurs — le poster avant, la surface pendant — ouvre
    /// le plein écran, où la galerie reprend le moteur partagé à la même
    /// position. Les gestes vivent tous DANS le lecteur : un tap simultané
    /// posé sur la tuile faisait jouer ET ouvrir sur un seul toucher.
    ///
    /// PAS de `.frame(maxWidth: .infinity, maxHeight: .infinity)` sur le
    /// `VideoAvailabilityResolver` : ça écraserait la contrainte d'`.aspectRatio`
    /// posée par le `_InlineRenderer` interne, et la bulle s'aplatirait en
    /// paysage au moment du tap-play.
    private var videoBody: some View {
        ZStack {
            Color.black
            CardBounceReader { bounce in
                VideoAvailabilityResolver(attachment: attachment) { availability, onDownload in
                    MeeshyVideoPlayer(
                        attachment: attachment,
                        style: .inline,
                        controls: .inlineMinimal,
                        accentColor: contactColor,
                        frame: .bubble,
                        availability: availability,
                        playButtonDiameter: solo ? 64 : 44,
                        surfaceTapExpands: true,
                        onDownload: onDownload,
                        onExpand: { CardBounceAction.perform(openFullscreen, through: bounce) }
                    )
                }
            }
            .overlay(alignment: .bottom) {
                MediaConsumptionProgressBar(
                    attachmentId: attachment.id,
                    accentHex: contactColor,
                    servedConsumption: attachment.currentUserConsumption,
                    totalDuration: Double(attachment.duration ?? 0) / 1000.0)
            }
            viewCountBadge
        }
        .clipped()
        // #9910 — la vidéo de grille montre ce qu'elle a récolté, comme la
        // photo voisine ; en HAUT à gauche, le bas portant la barre de lecture
        // et les contrôles du lecteur.
        .overlay(alignment: .topLeading) { reactionsBadge }
        // #25460 — l'envoi se lit SUR le bouton lecture du lecteur.
        .modifier(PieceUploadOnPlayControl(attachment: attachment, accentColor: contactColor,
                                           deliveryStatus: messageDeliveryStatus, fallback: uploadAlignment,
                                           fallbackLayout: MediaTileDownloadPlacement.uploadLayout(overflowCount: overflowCount)))
        .overlay(alignment: .topTrailing) { inPhoneMark }
        .modifier(ElasticPress())
        // Recette du 2026-10-10 : sans geste à elle, le double tap d'une vidéo
        // tombait sur celui de la cellule et ouvrait le menu d'édition du
        // message. Il ouvre le sélecteur de CETTE pièce, comme la photo.
        .modifier(QuickReactionDoubleTap(isEnabled: canReactPerImage, piece: offersPiecePreview ? attachment.id : nil) {
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { showReactionPicker = true }
        })
        .modifier(MessagePieceLongPress(attachmentId: attachment.id, enabled: !ComposableAttachment.isProtected(attachment), alone: solo))
        .modifier(PieceSpotlightRing(attachmentId: attachment.id, accentHex: contactColor))
        .modifier(MediaZoomAnchor(id: MediaZoomLaw.id(.conversation, attachment.id), cornerRadius: zoomRadius))
        .overlay {
            AttachmentReactionPickerOverlay(isPresented: $showReactionPicker) { emoji in
                onReactToAttachment?(attachment.id, emoji)
            }
        }
    }

    // MARK: - Sub-Views (each returns `some View` but at one bounded depth)

    /// #12333 — ce que VoiceOver dit de la pièce : la description de l'auteur
    /// ou, à défaut, la transcription, dans la langue du lecteur (Prisme, rang
    /// par rang). `nil` sous protection : la loi du SDK ne décrit pas une pièce
    /// à vue unique, floutée ou chiffrée, et la passerelle ne la sert pas.
    private var spokenDescription: String? {
        attachment.servedDescription(preferredLanguages: ReaderPrism.displayed(for: AuthManager.shared.currentUser, as: .message))?.text
    }

    /// #25195 — ce que VoiceOver dit de la tuile : son rang dans le lot, puis
    /// sa description servie. Sans nom, la grille rendait des boutons muets.
    private var spokenTile: String {
        MediaPieceSpeech.gridTile(isVideo: attachment.type == .video,
                                  position: allVisualAttachments.firstIndex { $0.id == attachment.id },
                                  count: allVisualAttachments.count,
                                  description: spokenDescription)
    }

    @ViewBuilder
    private var mediaLayer: some View {
        switch attachment.type {
        case .image:
            AnimatedAttachmentImage(mimeType: animationMimeType, fileUrl: attachment.fileUrl,
                                    pointSize: cellPointWidth, inGrid: !solo || overflowCount > 0,
                                    byteSize: attachment.fileSize, contentMode: solo ? .fit : .fill) {
                BubbleGridImageView(attachment: attachment, cellPointWidth: cellPointWidth,
                                    contentMode: solo ? .fit : .fill,
                                    onFullImageLoaded: { displayedImageLanded = true })
            }
        case .video:
            ConversationVideoPoster(attachment: attachment,
                                    accentHex: contactColor,
                                    playButtonDiameter: solo ? 64 : 44,
                                    showsPlaybackCue: videoPresentation.showsPlaybackCue)
        default:
            EmptyView()
        }
    }

    @ViewBuilder
    private var overflowOverlay: some View {
        if overflowCount > 0 {
            MediaTileOverflowLabel(count: overflowCount)
        }
    }

    /// #11569 — la case « +N » pose son badge au coin, en forme compacte,
    /// comme la case du Fil ; les autres cases le gardent au centre.
    private var downloadPlacement: MediaTileDownloadPlacement {
        MediaTileDownloadPlacement.resolve(surface: .bubbleGrid, overflowCount: overflowCount)
    }

    @ViewBuilder
    private var blurOverlay: some View {
        if attachmentIsProtected && !isRevealed {
            AttachmentBlurOverlayView(
                isViewOnce: attachment.declaresViewOnce,
                hint: ProtectedContentTap.resolve(cell: attachment).accessibilityHint,
                onReveal: handleReveal
            )
        }
    }

    @ViewBuilder
    private var viewCountBadge: some View {
        if attachment.declaresViewOnce && attachment.viewOnceCount > 0 {
            VStack {
                HStack {
                    Spacer()
                    Text("\(attachment.viewOnceCount)")
                        // Doctrine 86i : compteur dans une pastille circulaire fixe 18×18 → figé.
                        .font(MeeshyFont.relative(MeeshyFont.microSize, weight: .bold, design: .monospaced))
                        .foregroundStyle(Color.white)
                        .frame(width: 18, height: 18)
                        .background(
                            Circle()
                                .fill(MeeshyColors.error.opacity(MeeshyOpacity.intense))
                        )
                }
                .padding(MeeshySpacing.xsPlus)
                Spacer()
            }
            .accessibilityLabel(Text(String(localized: "bubble.media.a11y.viewCount", defaultValue: "\(attachment.viewOnceCount) vues", bundle: .main)))
        }
    }

    /// #25138 — l'anneau d'ENVOI de cette pièce : la même vue que le
    /// téléchargement, à la même place, sauf sur la case qui porte le lecteur.
    private var uploadAlignment: Alignment {
        MediaTileDownloadPlacement.uploadAlignment(surface: .bubbleGrid, overflowCount: overflowCount,
                                                   hostsVideoPlayer: attachment.type == .video && videoPresentation.hostsPlayer)
    }

    private var uploadBadgeOverlay: some View {
        PieceUploadBadge(
            attachment: attachment,
            accentColor: contactColor,
            messageDeliveryStatus: messageDeliveryStatus,
            layout: MediaTileDownloadPlacement.uploadLayout(overflowCount: overflowCount)
        )
    }

    private var inPhoneMark: some View {
        PieceInPhoneMark(attachmentId: attachment.id,
                         isHiddenByProtection: attachmentIsProtected)
    }

    @ViewBuilder
    private var downloadBadgeOverlay: some View {
        if !attachmentIsProtected || isRevealed {
            DownloadBadgeView(
                attachment: attachment,
                accentColor: contactColor,
                messageDeliveryStatus: messageDeliveryStatus,
                onShareFile: { url in
                    shareURL = url
                    showShareSheet = true
                },
                displayedURL: BubbleGridImageView.displayedURL(for: attachment,
                                                               cellPointWidth: cellPointWidth,
                                                               displayScale: displayScale),
                displayedImageLanded: displayedImageLanded,
                form: downloadPlacement.form,
                tileHostsVideoPlayer: videoPresentation.hostsPlayer
            )
        }
    }

    // MARK: - Actions

    private func handleTap() {
        guard !attachmentIsProtected || isRevealed else { return handleReveal() }
        openFullscreen()
    }

    /// L'ouverture elle-même, sans la garde de révélation.
    ///
    /// Extraite parce que `handleReveal` doit ouvrir DANS LE MÊME geste que la
    /// révélation (#7499) : repasser par `handleTap` relirait `isRevealed` à
    /// travers la liaison qu'on vient d'écrire, ce qui fait dépendre
    /// l'ouverture d'un ordre de propagation SwiftUI au lieu du code.
    private func openFullscreen() {
        if overflowCount > 0 {
            carouselIndex = allVisualAttachments.firstIndex(where: { $0.id == attachment.id }) ?? 0
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                showCarousel = true
            }
        } else {
            fullscreenAttachment = attachment
        }
    }

    /// **Un toucher sur une pièce cachée** suit `ProtectedContentTap` :
    ///
    /// - floutée : révélée SUR PLACE dans sa case (#8389) ; le toucher suivant
    ///   passe par `handleTap` et ouvre son plein écran, comme tout média ;
    /// - à vue unique : son plein écran s'ouvre DIRECTEMENT (#8009). On OUVRE,
    ///   on ne consomme pas (#7499) : la consommation part à la FERMETURE du
    ///   plein écran, depuis l'hôte qui possède la galerie (`onMediaTap`
    ///   l'arme), sur CETTE pièce, jamais par le carrousel en ligne.
    private func handleReveal() {
        switch ProtectedContentTap.resolve(cell: attachment) {
        case .openFullscreen(let media):
            onOpenProtected(media)
        case .revealInPlace:
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                _ = revealedAttachmentIds.insert(attachment.id)
            }
        default:
            break
        }
    }
}

// MARK: - BubbleSoloImageFrame — la case d'une image seule suit son ratio (#18678)

/// **Une image seule s'affiche entière, à ses proportions** (retour porteur,
/// #18678) : portrait, paysage ou carré, bornée en largeur (`maxWidth`) et en
/// hauteur (`maxHeightRatio` × largeur, le plafond de la vidéo seule), jamais
/// recadrée. Un ratio extrême garde un plancher `minSide` sur l'autre côté ;
/// l'image y est posée en `.fit`. Sans dimensions connues, la case historique.
/// La grille à 2, 3 et 4+ pièces reste en remplissage : seule l'image seule
/// change. Partagée par la bulle et le Fil (`FocalMediaGridLayout`).
nonisolated enum BubbleSoloImageFrame {
    static let maxHeightRatio: CGFloat = 1.6
    static let minSide: CGFloat = 80
    static let fallbackHeight: CGFloat = 240

    static func size(width: Int?, height: Int?, maxWidth: CGFloat,
                     maxHeight: CGFloat? = nil, minSide: CGFloat = minSide) -> CGSize {
        guard let width, let height, width > 0, height > 0 else {
            return CGSize(width: maxWidth, height: fallbackHeight)
        }
        let ratio = CGFloat(width) / CGFloat(height)
        let fitted = min(maxWidth / ratio, maxHeight ?? maxWidth * maxHeightRatio)
        let boxWidth = max(min(maxWidth, fitted * ratio), min(minSide, maxWidth))
        return CGSize(width: boxWidth.rounded(), height: max(fitted, minSide).rounded())
    }
}

// MARK: - BubbleGridImageView (extracted so its `some View` is bounded)

fileprivate struct BubbleGridImageView: View {
    let attachment: MessageAttachment
    /// Largeur en points de la cellule (décidée par `visualMediaGrid`). Sert à
    /// choisir la variante d'image la plus légère suffisante (bande passante 5.2).
    let cellPointWidth: CGFloat
    /// `.fit` pour l'image seule, dont la case suit déjà son ratio
    /// (`BubbleSoloImageFrame`) : elle n'est jamais coupée (#18678).
    var contentMode: ContentMode = .fill
    /// Le plein format affiché est résident — relayé au badge (#10370).
    var onFullImageLoaded: (@MainActor () -> Void)? = nil

    @Environment(\.displayScale) private var displayScale: CGFloat

    /// 5.2 — l'URL que la case AFFICHE (`BubbleImageSourceLaw`) : une forme
    /// déjà sur l'appareil d'abord, sinon la plus petite variante
    /// `>= largeur d'affichage en px`, ou l'original sans variante (image
    /// chiffrée). Site unique : le badge y lit la MÊME URL que celle que la
    /// case charge (#10370).
    static func displayedURL(for attachment: MessageAttachment, cellPointWidth: CGFloat,
                             displayScale: CGFloat,
                             isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice) -> String? {
        BubbleImageSourceLaw.displayedURL(
            variants: attachment.imageVariants ?? [],
            originalURL: attachment.fileUrl,
            originalWidth: attachment.width,
            targetWidthPx: Int((cellPointWidth * displayScale).rounded()),
            isOnDevice: isOnDevice
        )
    }

    /// L'original posé sur l'appareil par le bouton de la bulle relit la
    /// source affichée et relance le chargement retenu par la politique.
    var body: some View {
        OriginalLandingReload(fileUrl: attachment.fileUrl) { originalLanded in
            image(originalLanded: originalLanded)
        }
    }

    @ViewBuilder
    private func image(originalLanded: Bool) -> some View {
        let originalFull = attachment.fileUrl.isEmpty ? nil : attachment.fileUrl
        let thumbUrl = attachment.thumbnailUrl?.isEmpty == false ? attachment.thumbnailUrl : nil
        let selectedFull = Self.displayedURL(for: attachment, cellPointWidth: cellPointWidth,
                                             displayScale: displayScale)
        // N6 — quand une variante allégée est choisie (≠ original), le thumbHash
        // couvre déjà le remplissage instantané : on saute le tier thumbnail pour
        // ne pas télécharger thumbnail + variante.
        let pickedLighterVariant = selectedFull != nil && selectedFull != originalFull
        let effectiveThumb = pickedLighterVariant ? nil : thumbUrl
        let urlStr = selectedFull ?? thumbUrl ?? ""

        if !urlStr.isEmpty {
            ProgressiveCachedImage(
                thumbHash: attachment.thumbHash,
                thumbnailUrl: effectiveThumb,
                fullUrl: selectedFull,
                targetSize: CGSize(width: cellPointWidth, height: cellPointWidth),
                onFullImageLoaded: onFullImageLoaded,
                reloadToken: originalLanded,
                byteSize: attachment.fileSize
            ) {
                Color(hex: attachment.thumbnailColor).shimmer()
            }
            .aspectRatio(contentMode: contentMode)
            .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
            .clipped()
        } else {
            Color(hex: attachment.thumbnailColor)
                .overlay(Image(systemName: "photo").foregroundStyle(Color.white.opacity(MeeshyOpacity.strong)))
        }
    }
}

// MARK: - Attachment Blur Overlay (standalone struct to avoid type-checker ambiguity)

private struct AttachmentBlurOverlayView: View {
    let isViewOnce: Bool
    let hint: String?
    let onReveal: () -> Void

    var body: some View {
        ZStack {
            MeeshyColors.mediaScrim
                .background(.ultraThinMaterial)

            VStack(spacing: MeeshySpacing.xs) {
                Image(systemName: "eye.slash.fill")
                    .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .medium))
                    .foregroundStyle(.white)

                Text(isViewOnce ? String(localized: "bubble.media.viewOnce", defaultValue: "Voir une fois", bundle: .main) : String(localized: "bubble.media.masked", defaultValue: "Contenu masqué", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(.white)

                Text(String(localized: "bubble.media.tapToView", defaultValue: "Toucher pour voir", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.microSize))
                    .foregroundStyle(MeeshyColors.mediaChromeTertiary)
            }
        }
        .contentShape(Rectangle())
        .accessibilityElement(children: .combine)
        .accessibilityLabel(isViewOnce ? String(localized: "bubble.media.a11y.viewOnce", defaultValue: "Média à voir une fois", bundle: .main) : String(localized: "bubble.media.a11y.masked", defaultValue: "Média masqué", bundle: .main))
        .accessibilityHint(hint ?? "")
        .modifier(CardFrankTap(onOpen: onReveal))
    }
}

/// #12333, #25195 — la tuile visuelle se dit en UN élément : son rang, sa
/// description servie, et le toucher qui l'ouvre. Une pièce encore voilée
/// garde l'élément de son voile, qui porte « révéler ».
private struct GridTileSpeech: ViewModifier {
    let label: String
    let speaks: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if speaks {
            content
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(Text(label))
                .accessibilityAddTraits([.isImage, .isButton])
        } else {
            content
        }
    }
}
