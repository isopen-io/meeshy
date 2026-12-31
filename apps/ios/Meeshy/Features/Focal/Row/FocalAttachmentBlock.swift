import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - FocalMediaGridLayout — géométrie pure (WS-3, §3 « Types purs à extraire »)

/// Une cellule de la grille média du Fil : largeur/hauteur en points,
/// `overflowCount` (`> 0` seulement sur la dernière cellule visible d'une
/// grille `> 4` pièces jointes — le badge `+N`).
nonisolated struct FocalMediaSlot: Equatable {
    let width: CGFloat
    let height: CGFloat
    let overflowCount: Int

    init(width: CGFloat, height: CGFloat, overflowCount: Int = 0) {
        self.width = width
        self.height = height
        self.overflowCount = overflowCount
    }
}

/// Géométrie de la grille média du Fil — fonction PURE, testable sans SwiftUI
/// (contrat Focal §WS-3, « Types purs à extraire »).
///
/// **Les cases suivent les rapports de leurs pièces** (#25144, décision du
/// porteur) : `slots(ratios:maxWidth:)` traduit la loi PARTAGÉE
/// `MediaGridLayout` — la même que lit la bulle (`BubbleStandardLayout+Media`),
/// rejouée sur les vecteurs communs aux trois plateformes. Il n'existe plus de
/// hauteur fixe (180, 240) : deux paysages se posent côte à côte sans rognage,
/// un héros portrait prend sa hauteur, une rangée de quatre pièces reste
/// bornée. Une pièce SEULE n'est pas une grille : `soloImageSlot` et
/// `soloVideoSlot` ont leurs propres lois.
nonisolated enum FocalMediaGridLayout {

    /// La largeur nominale de la grille, la MÊME que celle de la bulle
    /// (`BubbleStandardLayout.gridMaxWidth`).
    static let gridMaxWidth: CGFloat = 300
    /// L'interstice de la loi partagée (`MediaGridLayout.defaultSpacing`).
    static let gridSpacing: CGFloat = MediaGridLayout.defaultSpacing

    /// Plafond de hauteur d'une vidéo solo, en multiple de la largeur — la
    /// MÊME loi que la bulle (`MeeshyMessageAttachment.videoHeight(forWidth:
    /// maxRatio:)`, 1.6) : une vidéo portrait 9:16 tient en 480 pt de haut sur
    /// 270 de large, sans bandes noires ; une 16:9 reste 300 × 169.
    static let soloVideoMaxHeightRatio: CGFloat = 1.6

    /// Emplacement d'une vidéo SOLO : la largeur se déduit de la hauteur et du
    /// format réel de la vidéo au lieu d'un 300 × 240 fixe qui letterboxait
    /// toute vidéo portrait dans une carte paysage (image 2). Sans métadonnées de taille: 16:9.
    static func soloVideoSlot(aspectRatio: CGFloat?, maxWidth: CGFloat = gridMaxWidth) -> FocalMediaSlot {
        let ratio = (aspectRatio ?? 0) > 0 ? aspectRatio! : 16.0 / 9.0
        let height = min(maxWidth / ratio, maxWidth * soloVideoMaxHeightRatio)
        let width = min(maxWidth, height * ratio)
        return FocalMediaSlot(width: width.rounded(), height: height.rounded())
    }

    /// Largeur de la grille pour une rangée de `rowWidth` : jamais plus que
    /// `gridMaxWidth`, jamais plus que la colonne de contenu — la rangée moins
    /// ses marges et la colonne de l'heure qui la flanque.
    ///
    /// Recette iPhone 16 Pro du 2026-09-25 (#7881) : la rangée reçoit 378 pt,
    /// la colonne de contenu 278. Une grille fixe de 300 débordait de 22 pt,
    /// et SwiftUI, recentrant ce qui déborde, la faisait partir 11 pt à gauche
    /// de l'avatar. `nil` (hôte qui ne connaît pas sa largeur) ⇒ le gabarit.
    static func gridWidth(rowWidth: CGFloat?) -> CGFloat {
        guard let rowWidth, rowWidth > 0 else { return gridMaxWidth }
        let column = rowWidth
            - 2 * FocalMetrics.Row.paddingHorizontal
            - FocalMetrics.Row.contentIndent
            - FocalMetrics.MetaColumn.reservedWidth
            - FocalMetrics.MetaColumn.spacing
        return min(gridMaxWidth, max(0, column).rounded(.down))
    }

    /// Emplacement d'une image SEULE : la MÊME loi que la bulle
    /// (`BubbleSoloImageFrame`), entière à ses proportions (#18678).
    static func soloImageSlot(width: Int?, height: Int?, maxWidth: CGFloat = gridMaxWidth) -> FocalMediaSlot {
        let size = BubbleSoloImageFrame.size(width: width, height: height, maxWidth: maxWidth)
        return FocalMediaSlot(width: size.width, height: size.height)
    }

    /// Les cases d'une grille de 2 pièces ou plus, dans l'ordre des pièces ;
    /// `[]` pour une pièce seule ou aucune. `ratios` porte UN rapport par pièce
    /// jointe (`MediaGridLayout.ratios(of:)`, `nil` = taille inconnue), TOUTES les
    /// pièces : au-delà de la quatrième elles ne se dessinent pas, et leur nombre
    /// fait le « +N » de la dernière case visible.
    ///
    /// **Jamais moins de cases que de pièces visibles** : une colonne sans place
    /// (largeur nulle, rangée trop étroite à la première mesure) donne des cases
    /// de taille nulle, pas une table vide — la rangée indexe cette table par
    /// pièce, et ne doit jamais en sortir.
    static func slots(ratios: [CGFloat?], maxWidth: CGFloat = gridMaxWidth) -> [FocalMediaSlot] {
        guard ratios.count >= 2 else { return [] }
        let visible = min(ratios.count, MediaGridLayout.maxCells)
        let hidden = MediaGridLayout.hiddenCount(pieces: ratios.count)
        let cells = MediaGridLayout.make(width: maxWidth, ratios: ratios, spacing: gridSpacing)?.cells
            ?? Array(repeating: MediaGridCell.zero, count: visible)
        return cells.enumerated().map { index, cell in
            FocalMediaSlot(width: cell.width, height: cell.height, overflowCount: index == visible - 1 ? hidden : 0)
        }
    }
}

// MARK: - FocalMediaProtection — flou / voir-une-fois, décision pure (F-083bis)

/// État de protection d'UNE pièce jointe, à un instant `isRevealed` donné —
/// fonction PURE, testable sans SwiftUI (même discipline que
/// `FocalMediaGridLayout`/`FocalAudioRouting`).
nonisolated enum FocalMediaProtectionState: Equatable {
    /// Rien à masquer — la case `mediaLayer` se rend normalement.
    case none
    /// Flouté/masqué, PAS révélé — `isViewOnce` distingue le libellé
    /// (« Voir une fois » vs « Contenu masqué »), miroir de la même
    /// distinction côté `AttachmentBlurOverlayView` (`private`, non
    /// réutilisable — RE-PREUVE, cf. doc de `FocalGridCell`).
    case blurred(isViewOnce: Bool)
}

nonisolated enum FocalCellTap: Equatable {
    /// Lever le flou sur place.
    case reveal
    /// Ouvrir le plein écran ; `reblurs` : la case reprend son flou derrière.
    case openFullscreen(reblurs: Bool)
}

nonisolated enum FocalMediaProtection {
    /// `attachment.isBlurred || attachment.isViewOnce`, ET pas encore
    /// révélé ⇒ `.blurred`. Une fois révélé (`isRevealed == true`), TOUJOURS
    /// `.none` — y compris pour `isViewOnce`, le média redevient net le
    /// temps de la fenêtre de révélation (portée par `BubbleBlurRevealController`,
    /// réutilisé tel quel côté vue, §WS-0-adjacent : lifecycle PUR, non
    /// `fileprivate`).
    static func state(for attachment: MessageAttachment, isRevealed: Bool, messageRevealed: Bool = false) -> FocalMediaProtectionState {
        guard !isRevealed, attachment.declaresBlur || attachment.declaresViewOnce else { return .none }
        guard !(messageRevealed && !attachment.declaresViewOnce) else { return .none }
        return .blurred(isViewOnce: attachment.declaresViewOnce)
    }

    /// **Ce que fait un toucher sur une case** (#8537, directive porteur
    /// 2026-09-28 : « permettre au toucher d'afficher directement le contenu
    /// flouté […] et de voir l'image en plein écran avant que le flou ne
    /// revienne »). Une pièce floutée se révèle sur place ; révélée, elle
    /// s'ouvre en plein écran et son flou revient DERRIÈRE lui — on retrouve la
    /// case voilée à la sortie. Une pièce que le MESSAGE révèle s'ouvre
    /// directement : le minuteur du message rendra le flou. La vue unique ouvre
    /// son plein écran directement (#8009).
    static func tap(on attachment: MessageAttachment, isRevealed: Bool, messageRevealed: Bool) -> FocalCellTap {
        guard case .blurred = state(for: attachment, isRevealed: isRevealed, messageRevealed: messageRevealed) else {
            return .openFullscreen(reblurs: isRevealed && attachment.declaresBlur && !attachment.declaresViewOnce)
        }
        switch ProtectedContentTap.resolve(cell: attachment) {
        case .revealInPlace: return .reveal
        default: return .openFullscreen(reblurs: false)
        }
    }

    /// Pastille de compte « vue unique » — miroir de `viewCountBadge`
    /// (`BubbleGridCell`, `private`) : affichée seulement si `isViewOnce`
    /// ET qu'un compte existe déjà (`viewOnceCount > 0`), INDÉPENDAMMENT de
    /// `isRevealed` (le compte reste visible même après révélation — même
    /// règle que la source réelle).
    static func showsViewOnceBadge(for attachment: MessageAttachment) -> Bool {
        attachment.declaresViewOnce && attachment.viewOnceCount > 0
    }
}

// MARK: - FocalGridCell — cellule nominale (évite la crash de démangling, §WS-3)

/// Cellule nominale d'une grille média du Fil — image ou vidéo, RADIUS 16
/// (`FocalMetrics.Media.radius`), aucune bulle, aucun `cornerRadius: 18`.
///
/// **RE-PREUVE (§0 avant écriture, F-082)** : le contrat §WS-3 nomme
/// `BubbleGridCell` (« struct nominale existante ») comme réutilisation.
/// Relecture de `BubbleStandardLayout+Media.swift:264` (`fileprivate struct
/// BubbleGridCell`), `:536` (`fileprivate struct BubbleGridImageView`),
/// `:585` (`fileprivate struct BubbleGridVideoThumbnailView`) : LES TROIS
/// SONT `fileprivate` — inaccessibles hors de ce fichier, y compris depuis
/// `Focal/Row/`. Le contrat cite un composant que le code réel ne permet
/// PAS d'importer. `BubbleStandardLayout+Media.swift` est listé au contrat
/// §1.3 (« lu, jamais modifié ») — élargir son access control (`fileprivate`
/// → `internal`) éditerait un fichier hors propriété WS-3, donc exclu.
///
/// Résolution retenue : `FocalGridCell` REPREND la LEÇON structurelle de
/// `BubbleGridCell` (struct nominale plutôt qu'un `@ViewBuilder` à branches
/// conditionnelles inlinées — la cause du crash `swift_getTypeByMangledNameInContextImpl`
/// documentée sur ce fichier) SANS réutiliser son TYPE. Le rendu réutilise
/// les primitives réellement accessibles : `ProgressiveCachedImage`,
/// `VideoAvailabilityResolver` + `MeeshyVideoPlayer` (jeu inline minimal,
/// #8231), `DownloadBadgeView` (`internal`, non `fileprivate` — vérifié).
///
/// **Flou / voir-une-fois (arbitrage F-083bis, planche des 25 cas)** :
/// `AttachmentBlurOverlayView` et `viewCountBadge` (`BubbleGridCell`) sont
/// `private` — non réutilisables (même RE-PREUVE que `BubbleGridCell`
/// lui-même). Reconstruits NATIVEMENT ici (même approche que
/// `Focal/Row/FocalSystemRows.swift`) : mêmes clés i18n
/// (`bubble.media.viewOnce`/`.masked`/`.tapToView`/`.a11y.*`, un seul
/// domicile — jamais dupliquées), même geste (`ProtectedContentTap`) : une
/// pièce FLOUTÉE se révèle sur place dans sa case (#8389) et s'ouvre en plein
/// écran au toucher suivant ; une pièce à VUE UNIQUE ouvre son plein écran
/// directement (#8009). La décision (« flouter ou pas ») est PURE
/// (`FocalMediaProtection`, ci-dessus), testable sans rendu.
///
/// **La PASTILLE des réactions est entrée dans le périmètre**
/// (#6793, directive porteur : « Les reactions des medias doivent etre remonté
/// et affiché sur les medias dans les conversations ! »).
///
/// Ce doc-comment la rangeait « hors périmètre, accepté par arbitrage », faute
/// de critère d'acceptation §WS-3 — et il avait raison sur le moment. Mais le
/// mode Focal est le mode de lecture PAR DÉFAUT d'une conversation : une
/// réaction posée sur une pièce n'était donc visible NULLE PART dans le fil,
/// et le geste avait l'air de n'avoir rien fait. C'est l'aveu que ce paragraphe
/// portait sans qu'on le relise.
///
/// Ce qui est monté ici est la pastille PARTAGÉE (`AttachmentReactionBadge`),
/// pas une seconde écriture : la tuile de bulle et le plein écran montent
/// exactement la même, et une garde d'inventaire tient les trois ensemble.
///
/// **Le GESTE est entré à son tour** (#9910, suivi de #6793):
/// le double tap ouvre le MÊME sélecteur que la tuile de bulle
/// (`AttachmentReactionPickerOverlay`), sous la MÊME garde
/// (`AttachmentReactionOffer`), et l'appui long ouvre l'aperçu de CETTE pièce
/// (#9907) — un geste, un effet, quel que soit le mode de lecture.
struct FocalGridCell: View {
    let attachment: MessageAttachment
    let slot: FocalMediaSlot
    let accentHex: String
    let messageDeliveryStatus: Message.DeliveryStatus
    var onTap: ((MessageAttachment) -> Void)? = nil
    /// Consomme le compteur voir-une-fois AVANT de révéler — miroir exact
    /// de `BubbleGridCell.onConsumeViewOnce` (même signature, même contrat
    /// d'appel : succès → révélation).
    var onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil
    /// Réagir à CETTE pièce (`attachmentId`, `emoji`) — #9910. `nil` ⇒ aucun
    /// geste de réaction (loi 4 : un contrôle existe s'il a un effet).
    var onReactToAttachment: ((String, String) -> Void)? = nil
    /// La pièce est-elle seule dans son message ? Une pièce seule laisse la
    /// réaction et l'appui long au MESSAGE, comme la tuile de bulle.
    var isSolo: Bool = true

    @State private var isRevealed = false
    @State private var showReactionPicker = false
    /// L'image affichée est arrivée — relayé au badge (#10370, #18678).
    @State private var displayedImageLanded = false
    @Environment(\.focalMessageRevealed) private var messageRevealed
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    /// La MÊME garde que la tuile de bulle (`AttachmentReactionOffer`).
    private var canReact: Bool {
        AttachmentReactionOffer.offersReaction(surface: .bubbleGrid(isSolo: isSolo),
                                               attachment: attachment,
                                               hasHandler: onReactToAttachment != nil)
    }

    private var protectionState: FocalMediaProtectionState {
        FocalMediaProtection.state(for: attachment, isRevealed: isRevealed, messageRevealed: messageRevealed)
    }

    var body: some View {
        ZStack {
            Color.black
            if case .none = protectionState {
                mediaLayer
            }
            overflowOverlay
        }
        .frame(width: slot.width, height: slot.height)
        .clipShape(RoundedRectangle(cornerRadius: FocalMetrics.Media.radius))
        .clipped()
        .contentShape(Rectangle())
        // Déclaré AVANT le simple tap (seul arbitrage que SwiftUI connaisse),
        // et seulement quand la pièce offre la réaction : une case seule ou
        // protégée garde un toucher immédiat.
        .modifier(FocalPieceDoubleTap(enabled: canReact) {
            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { showReactionPicker = true }
        })
        .modifier(CardFrankTap(onOpen: handleTap))
        .task(id: isRevealed) { await reblurAfterVisibility() }
        .overlay { protectionOverlay }
        .overlay(alignment: downloadPlacement.alignment) {
            if case .none = protectionState {
                DownloadBadgeView(
                    attachment: attachment,
                    accentColor: accentHex,
                    messageDeliveryStatus: messageDeliveryStatus,
                    displayedURL: displayedImageURL,
                    displayedImageLanded: displayedImageLanded,
                    form: downloadPlacement.form,
                    tileHostsVideoPlayer: videoPresentation.hostsPlayer
                )
            }
        }
        // #25138 — l'anneau d'ENVOI de cette pièce, le même qu'en Bulles ; #25460 — sur
        // le bouton lecture quand la pièce se joue.
        .modifier(PieceUploadOnPlayControl(
            attachment: attachment, accentColor: accentHex, deliveryStatus: messageDeliveryStatus,
            fallback: MediaTileDownloadPlacement.uploadAlignment(
                surface: .focalGrid, overflowCount: slot.overflowCount,
                hostsVideoPlayer: attachment.type == .video && videoPresentation.hostsPlayer),
            fallbackLayout: MediaTileDownloadPlacement.uploadLayout(overflowCount: slot.overflowCount)))
        .overlay(alignment: .topTrailing) { viewOnceBadge }
        .overlay(alignment: .bottomLeading) { reactionsBadge }
        .modifier(ElasticPress())
        .modifier(MessagePieceLongPress(attachmentId: attachment.id,
                                        enabled: !ComposableAttachment.isProtected(attachment), alone: isSolo))
        .modifier(PieceSpotlightRing(attachmentId: attachment.id, accentHex: accentHex))
        .modifier(MediaZoomAnchor(id: MediaZoomLaw.id(.conversation, attachment.id), cornerRadius: FocalMetrics.Media.radius))
        .overlay {
            AttachmentReactionPickerOverlay(isPresented: $showReactionPicker) { emoji in
                onReactToAttachment?(attachment.id, emoji)
            }
        }
    }

    /// Une pièce floutée se révèle SUR PLACE (#8389) ; révélée, à vue unique
    /// ou claire, le toucher ouvre son plein écran sur CETTE pièce — et le flou
    /// d'une pièce révélée revient derrière lui (#8537).
    private func handleTap() {
        switch FocalMediaProtection.tap(on: attachment, isRevealed: isRevealed, messageRevealed: messageRevealed) {
        case .reveal:
            meeshyWithMotion(.morph, reduceMotion: reduceMotion) { isRevealed = true }
        case .openFullscreen(let reblurs):
            if reblurs { isRevealed = false }
            onTap?(attachment)
        }
    }

    /// La révélation d'une case a une FIN, comme celle d'un message : sans
    /// toucher, le flou revient après la durée de visibilité.
    private func reblurAfterVisibility() async {
        guard isRevealed, attachment.declaresBlur, !attachment.declaresViewOnce else { return }
        guard await cancellableSleep(for: .seconds(BubbleBlurRevealLifecycle.defaultRevealDuration)), !Task.isCancelled else { return }
        withAnimation(.easeOut(duration: BubbleBlurRevealLifecycle.Phase.blurApply.duration)) { isRevealed = false }
    }

    /// **Ce que la pièce a récolté** (#6793) — même coin et même dessin que la
    /// tuile de bulle : le bas-droite est pris par le badge de téléchargement,
    /// le haut-droite par le compteur de vue unique.
    ///
    /// **Une pièce PROTÉGÉE n'annonce rien**, pas même le nombre de personnes
    /// qui y ont réagi : un compte est déjà un fait sur un contenu qu'une vue
    /// unique, un flou ou un chiffrement retiennent (leçon § 275 — une
    /// protection se mesure sur tout ce que la charge transporte).
    @ViewBuilder
    private var reactionsBadge: some View {
        if case .none = protectionState,
           let modèle = AttachmentReactionBadgeModel.make(
                summary: attachment.reactionSummary,
                currentUserReactions: attachment.currentUserReactions) {
            AttachmentReactionBadge(model: modèle, accent: Color(hex: accentHex))
                .padding(MeeshySpacing.xs)
        }
    }

    /// #4984 — une pièce protégée ne joue rien et ne dit pas qu'elle bouge.
    private var animationMimeType: String {
        if case .none = protectionState { return attachment.mimeType }
        return ""
    }

    /// L'image de la case : la forme servie qui couvre SA largeur, comme la tuile de bulle, jamais l'original (#26656).
    private var imageSource: FeedImageSource {
        FeedImageSource.of(attachment, targetWidthPx: Int((slot.width * displayScale).rounded()))
    }

    /// L'URL que la case charge, relue par le badge (#18678).
    private var displayedImageURL: String? {
        guard attachment.type != .image else { return imageSource.url }
        return attachment.fileUrl.isEmpty ? nil : attachment.fileUrl
    }

    @ViewBuilder
    private var mediaLayer: some View {
        switch attachment.type {
        case .image:
            AnimatedAttachmentImage(mimeType: animationMimeType, fileUrl: attachment.fileUrl,
                                    pointSize: max(slot.width, slot.height),
                                    inGrid: !isSolo || slot.overflowCount > 0,
                                    byteSize: attachment.fileSize, contentMode: isSolo ? .fit : .fill) {
                OriginalLandingReload(fileUrl: attachment.fileUrl) { originalLanded in
                    ProgressiveCachedImage(
                        thumbHash: attachment.thumbHash,
                        source: imageSource,
                        targetSize: CGSize(width: slot.width, height: slot.height),
                        onFullImageLoaded: { displayedImageLanded = true },
                        reloadToken: originalLanded,
                        byteSize: attachment.fileSize
                    ) {
                        Color(hex: attachment.thumbnailColor).shimmer()
                    }
                    .aspectRatio(contentMode: isSolo ? .fit : .fill)
                    .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
                    .clipped()
                }
            }

        case .video where !videoPresentation.hostsPlayer:
            // #11586 — la case « +N » ouvre la galerie : une image fixe, sans
            // lecteur ni bouton lecture sous le libellé.
            ConversationVideoPoster(attachment: attachment,
                                    accentHex: accentHex,
                                    showsPlaybackCue: videoPresentation.showsPlaybackCue)

        case .video:
            // #8231 — lecture inline à trois contrôles (son, lecture/pause,
            // plein écran) ; toucher la vidéo hors contrôles ouvre le plein
            // écran. Les gestes du lecteur passent avant celui de la cellule.
            CardBounceReader { bounce in
                VideoAvailabilityResolver(attachment: attachment) { availability, onDownload in
                    MeeshyVideoPlayer(
                        attachment: attachment,
                        style: .inline,
                        controls: .inlineMinimal,
                        accentColor: accentHex,
                        frame: .bubble,
                        availability: availability,
                        playButtonDiameter: 44,
                        surfaceTapExpands: true,
                        onDownload: onDownload,
                        onExpand: { CardBounceAction.perform({ onTap?(attachment) }, through: bounce) }
                    )
                }
            }

        default:
            EmptyView()
        }
    }

    @ViewBuilder
    private var overflowOverlay: some View {
        if slot.overflowCount > 0 {
            MediaTileOverflowLabel(count: slot.overflowCount)
        }
    }

    /// #11586 — la MÊME loi que la tuile de bulle : la case « +N » ne monte
    /// pas de lecteur. Une pièce protégée n'a pas de `mediaLayer` du tout.
    private var videoPresentation: MediaTileVideoPresentation {
        MediaTileVideoPresentation.resolve(overflowCount: slot.overflowCount,
                                           isHiddenByProtection: protectionState != .none)
    }

    /// #11569 — la MÊME loi que la tuile de bulle : sur la case « +N », le
    /// badge prend le coin en forme compacte et laisse le centre au libellé.
    private var downloadPlacement: MediaTileDownloadPlacement {
        MediaTileDownloadPlacement.resolve(surface: .focalGrid, overflowCount: slot.overflowCount)
    }

    /// Recouvrement flou/masqué — natif (voir doc de tête). Rendu SEUL
    /// (aucun `mediaLayer` en dessous, garanti par `protectionState` gate
    /// dans `body`) : « la grille floutée ne rend pas l'image nette »,
    /// vérifié par `FocalMediaProtectionTests` (décision pure) +
    /// `FocalRichBlockEquatableTests` (garde source : `mediaLayer` posé
    /// derrière une condition sur `protectionState`).
    @ViewBuilder
    private var protectionOverlay: some View {
        if case .blurred(let isViewOnce) = protectionState {
            ZStack {
                Color.black.opacity(0.5)
                VStack(spacing: MeeshySpacing.xs) {
                    Image(systemName: "eye.slash.fill")
                        .font(MeeshyFont.relative(MeeshyIconSize.md, weight: .medium))
                        .foregroundStyle(.white)
                    Text(isViewOnce
                        ? String(localized: "bubble.media.viewOnce", defaultValue: "Voir une fois", bundle: .main)
                        : String(localized: "bubble.media.masked", defaultValue: "Contenu masqué", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                        .foregroundStyle(.white)
                    Text(String(localized: "bubble.media.tapToView", defaultValue: "Toucher pour voir", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.microSize))
                        .foregroundStyle(.white.opacity(0.7))
                }
            }
            .contentShape(Rectangle())
            .modifier(CardFrankTap(onOpen: handleTap))
            .accessibilityElement(children: .combine)
            .accessibilityLabel(isViewOnce
                ? String(localized: "bubble.media.a11y.viewOnce", defaultValue: "Média à voir une fois", bundle: .main)
                : String(localized: "bubble.media.a11y.masked", defaultValue: "Média masqué", bundle: .main))
            .accessibilityHint(ProtectedContentTap.resolve(cell: attachment).accessibilityHint ?? "")
            .accessibilityAddTraits(.isButton)
            .accessibilityAction { handleTap() }
        }
    }

    /// Pastille de compte « vue unique » — voir
    /// `FocalMediaProtection.showsViewOnceBadge`.
    @ViewBuilder
    private var viewOnceBadge: some View {
        if FocalMediaProtection.showsViewOnceBadge(for: attachment) {
            MeeshyBadge(.count(attachment.viewOnceCount), surface: .solid, kind: .err, size: .s18,
                        label: String(localized: "bubble.media.a11y.viewCount",
                                      defaultValue: "\(attachment.viewOnceCount) vues", bundle: .main))
                .padding(MeeshySpacing.xsPlus)
        }
    }
}

// MARK: - FocalAttachmentBlock (WS-3)

/// Bloc média NU de la rangée plate — à la colonne du nom (`Row.contentIndent`)
/// — grille 1/2/3/4+ via `FocalMediaGridLayout`, dont les cases suivent les
/// rapports de leurs pièces (`MediaGridLayout`, #25144),
/// radius `16` (`FocalMetrics.Media.radius`). Aucune bulle, aucun fond.
///
/// Vue PURE : entrées primitives uniquement, aucun `@State`, `Equatable`
/// (les `MessageAttachment` sont comparés par id + les champs mutables
/// d'usage, même patron que `BubbleContent.Attachments.==`).
struct FocalAttachmentBlock: View, Equatable {
    let items: [MessageAttachment]
    let accentHex: String
    let messageDeliveryStatus: Message.DeliveryStatus
    var onMediaTap: ((MessageAttachment) -> Void)? = nil
    var onConsumeViewOnce: ((String, @escaping (Bool) -> Void) -> Void)? = nil
    /// Réagir à une pièce (#9910) — la tuile Focal reçoit le geste de la bulle.
    var onReactToAttachment: ((String, String) -> Void)? = nil
    /// Largeur de la grille (`FocalMediaGridLayout.gridWidth(rowWidth:)`).
    var maxWidth: CGFloat = FocalMediaGridLayout.gridMaxWidth

    static func == (lhs: FocalAttachmentBlock, rhs: FocalAttachmentBlock) -> Bool {
        lhs.items.map(\.id) == rhs.items.map(\.id)
            && lhs.items.map(\.thumbnailUrl) == rhs.items.map(\.thumbnailUrl)
            && lhs.items.map(\.fileUrl) == rhs.items.map(\.fileUrl)
            && sameDeclaredSizes(lhs.items, rhs.items)
            // F-083bis : le flou/voir-une-fois affecte le rendu — mêmes
            // champs que `BubbleContent.Attachments.attachmentsHaveSameState`
            // (`isBlurred`/`viewOnceCount`), lu jamais modifié.
            && lhs.items.map(\.isBlurred) == rhs.items.map(\.isBlurred)
            && lhs.items.map(\.isViewOnce) == rhs.items.map(\.isViewOnce)
            && lhs.items.map(\.viewOnceCount) == rhs.items.map(\.viewOnceCount)
            // #9910 — la pastille de réaction se repeint : sans ces deux
            // champs, une réaction posée laissait la grille à l'identique.
            && lhs.items.map(\.reactionSummary) == rhs.items.map(\.reactionSummary)
            && lhs.items.map(\.currentUserReactions) == rhs.items.map(\.currentUserReactions)
            && lhs.accentHex == rhs.accentHex
            && lhs.messageDeliveryStatus == rhs.messageDeliveryStatus
            && lhs.maxWidth == rhs.maxWidth
    }

    /// #25144 : la grille suit le rapport de chaque pièce, donc sa taille
    /// déclarée — une taille qui arrive après coup repose la grille.
    private static func sameDeclaredSizes(_ lhs: [MessageAttachment], _ rhs: [MessageAttachment]) -> Bool {
        lhs.map(\.width) == rhs.map(\.width) && lhs.map(\.height) == rhs.map(\.height)
    }

    private var slots: [FocalMediaSlot] {
        FocalMediaGridLayout.slots(ratios: MediaGridLayout.ratios(of: items), maxWidth: maxWidth)
    }

    var body: some View {
        let visibleItems = Array(items.prefix(MediaGridLayout.maxCells))
        gridBody(visibleItems: visibleItems, slots: slots)
            .padding(.leading, FocalMetrics.Row.contentIndent)
    }

    /// Dispatch par arité — reprend la structure HStack/VStack de la bulle
    /// (`BubbleStandardLayout+Media.swift`) pour que la DISPOSITION (pas
    /// seulement les tailles) reste fidèle : 1 = solo (ses propres lois) ;
    /// 2 = HStack ; 3 = HStack(gauche, VStack(droite×2)) ; 4+ = VStack(HStack×2).
    /// Chaque case porte la taille que la loi de la grille lui donne
    /// (`slots`) : l'interstice entre elles est celui de la loi, donc la grille
    /// remplit exactement sa largeur.
    @ViewBuilder
    private func gridBody(visibleItems: [MessageAttachment], slots: [FocalMediaSlot]) -> some View {
        switch visibleItems.count {
        case 1:
            if visibleItems[0].type == .video {
                cell(visibleItems[0], FocalMediaGridLayout.soloVideoSlot(aspectRatio: visibleItems[0].videoAspectRatio, maxWidth: maxWidth))
            } else {
                cell(visibleItems[0], FocalMediaGridLayout.soloImageSlot(width: visibleItems[0].width,
                                                                        height: visibleItems[0].height,
                                                                        maxWidth: maxWidth))
            }
        case 2:
            HStack(spacing: FocalMediaGridLayout.gridSpacing) {
                cell(visibleItems[0], slots[0])
                cell(visibleItems[1], slots[1])
            }
        case 3:
            HStack(spacing: FocalMediaGridLayout.gridSpacing) {
                cell(visibleItems[0], slots[0])
                VStack(spacing: FocalMediaGridLayout.gridSpacing) {
                    cell(visibleItems[1], slots[1])
                    cell(visibleItems[2], slots[2])
                }
            }
        default:
            VStack(spacing: FocalMediaGridLayout.gridSpacing) {
                HStack(spacing: FocalMediaGridLayout.gridSpacing) {
                    cell(visibleItems[0], slots[0])
                    cell(visibleItems[1], slots[1])
                }
                HStack(spacing: FocalMediaGridLayout.gridSpacing) {
                    cell(visibleItems[2], slots[2])
                    cell(visibleItems[3], slots[3])
                }
            }
        }
    }

    private func cell(_ attachment: MessageAttachment, _ slot: FocalMediaSlot) -> FocalGridCell {
        FocalGridCell(
            attachment: attachment,
            slot: slot,
            accentHex: accentHex,
            messageDeliveryStatus: messageDeliveryStatus,
            onTap: onMediaTap,
            onConsumeViewOnce: onConsumeViewOnce,
            onReactToAttachment: onReactToAttachment,
            isSolo: items.count == 1
        )
    }
}

/// Le double tap d'une case Focal — posé SEULEMENT quand la pièce offre la
/// réaction : un `onTapGesture(count: 2)` présent fait attendre au simple tap
/// la fenêtre de désambiguïsation d'iOS (~250 ms), un coût qu'une case seule
/// ou protégée n'a pas à payer.
private struct FocalPieceDoubleTap: ViewModifier {
    let enabled: Bool
    let action: () -> Void

    func body(content: Content) -> some View {
        if enabled {
            content.meeshyNamedTapAction(
                String(localized: "media.react.title", defaultValue: "Réagir", bundle: .main),
                count: 2,
                perform: action
            )
        } else {
            content
        }
    }
}
