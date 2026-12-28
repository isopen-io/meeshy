// MARK: - BubbleCarouselView — inline paging carousel for a message's media
// Extracted from BubbleStandardLayout+Media.swift (no behaviour change).

import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

// MARK: - Bubble Carousel View (Native Paging + Elegant Transitions)

struct BubbleCarouselView: View {
    /// **Où le carrousel est montré** (#18824). Dans le fil, il s'ouvre depuis
    /// la case « +N » : une croix le referme, un toucher ouvre le plein écran.
    /// Dans l'aperçu d'appui long, il remplace la grille d'un message à
    /// plusieurs visuels : il défile et lit, sans croix ni plein écran.
    nonisolated enum Presentation: Equatable, Sendable {
        case thread
        case preview

        var showsCloseButton: Bool { self == .thread }
        var opensFullscreen: Bool { self == .thread }
    }

    let items: [MessageAttachment]

    /// La page `index` bornée aux pages existantes ; `nil` quand le message n'a
    /// plus aucun visuel (le carrousel peut rester monté un instant de plus).
    nonisolated static func currentAttachment(at index: Int, in items: [MessageAttachment]) -> MessageAttachment? {
        guard !items.isEmpty else { return nil }
        return items[max(0, min(index, items.count - 1))]
    }

    /// La page à montrer quand la liste a bougé sous le carrousel (une pièce
    /// retirée, ajoutée, réordonnée) : la pièce MONTRÉE si elle y est encore,
    /// à son nouveau rang — sinon la page voisine, bornée. L'indice seul
    /// désignait une autre pièce et l'indicateur disait « 3 / 2 ».
    nonisolated static func reanchoredPage(
        shownId: String?, index: Int, in items: [MessageAttachment]
    ) -> (id: String, index: Int)? {
        if let shownId, let kept = items.firstIndex(where: { $0.id == shownId }) {
            return (shownId, kept)
        }
        guard let fallback = currentAttachment(at: index, in: items),
              let at = items.firstIndex(where: { $0.id == fallback.id }) else { return nil }
        return (fallback.id, at)
    }
    @Binding var carouselIndex: Int
    @Binding var showCarousel: Bool
    @Binding var fullscreenAttachment: MessageAttachment?
    let contactColor: String
    let messageDeliveryStatus: Message.DeliveryStatus
    var footer: BubbleFooterModel = .empty
    var isDark: Bool = false
    var containerWidth: CGFloat = 260
    @Environment(\.carouselPresentation) private var presentation
    @Environment(\.displayScale) private var displayScale
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }

    @State private var currentPageID: String?
    /// L'URL de la vidéo de la page montrée : c'est ELLE qu'on libère en la
    /// quittant, même si la pièce a quitté la liste entre-temps.
    @State private var shownVideoURL: String?
    /// Les images du carrousel arrivées sur l'appareil : leur badge
    /// « télécharger » se tait (#10370).
    @State private var landedImageIds: Set<String> = []

    /// **La hauteur du pager : celle de la page la plus haute** (#8018).
    /// Chaque page tient ENTIÈRE à son rapport d'aspect, sans plafond : un
    /// portrait 9:16 fixe la hauteur (≈ largeur × 1,78), un paysage s'y pose
    /// en bandeau à ses proportions. C'est ce qui garde l'aperçu d'appui long
    /// en Bulles (#18824) sans aucune pièce rognée. Une pièce sans dimensions
    /// compte en 16:9 ; sans pièce, le repli de la scène (`SceneShape.aspect`).
    nonisolated static func pagerHeight(items: [MessageAttachment], width: CGFloat) -> CGFloat {
        items.map { width / ($0.videoAspectRatio ?? (16.0 / 9.0)) }.max() ?? width * SceneShape.aspect
    }

    /// La page visible : celle que le pager montre, sinon l'indice reçu.
    private var shownPage: Int {
        CarouselPageDots.page(of: currentPageID, in: items, fallback: carouselIndex)
    }

    var body: some View {
        VStack(spacing: 0) {
            ZStack(alignment: .top) {
                AdaptiveHorizontalPager(
                    items: items,
                    currentPageID: $currentPageID,
                    fillVertical: false,
                    carouselTransition: true
                ) { _, attachment in
                    carouselPage(attachment)
                }
                .frame(height: Self.pagerHeight(items: items, width: containerWidth))

                carouselTopBar
            }
            // Timestamp + delivery state — overlay footer. Aucune vidéo ne joue
            // dans le carrousel (#8231) : il n'a plus de raison de s'effacer.
            .overlay(alignment: .bottomTrailing) {
                BubbleFooter(model: footer, actions: .none, style: .overlay, isDark: isDark)
                    .equatable()
                    .padding(MeeshySpacing.sm)
            }

            if CarouselPageDots.showsDots(count: items.count) {
                CarouselPageDotsView(count: items.count, current: shownPage, accentHex: contactColor) { page in
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) { currentPageID = items[page].id }
                }
            }
        }
        .modifier(OverlayPreviewTouchZone(declares: presentation == .preview))
        .onAppear {
            guard let start = Self.currentAttachment(at: carouselIndex, in: items) else { return }
            currentPageID = start.id
            shownVideoURL = start.type == .video ? start.fileUrl : nil
        }
        .adaptiveOnChange(of: currentPageID) { oldID, newID in
            guard let newID,
                  let newIndex = items.firstIndex(where: { $0.id == newID })
            else { return }

            carouselIndex = newIndex
            let shown = items[newIndex]

            if oldID != newID {
                // BUG E fix : release (URL-gated) plutôt que pause sur
                // swipe-away — le player ne traîne pas en mémoire. La vidéo
                // QUITTÉE, par son URL : son ancien rang peut désigner une
                // autre pièce si la liste a bougé.
                if let leaving = shownVideoURL, leaving != shown.fileUrl {
                    SharedAVPlayerManager.shared.releaseInline(urlString: leaving)
                }
            }
            shownVideoURL = shown.type == .video ? shown.fileUrl : nil

            prefetchAdjacentPages(around: newIndex)
        }
        .adaptiveOnChange(of: items.map(\.id)) { _, _ in
            guard let landing = Self.reanchoredPage(shownId: currentPageID, index: carouselIndex, in: items) else { return }
            carouselIndex = landing.index
            if currentPageID != landing.id { currentPageID = landing.id }
        }
    }

    // MARK: - Top Bar

    private var carouselTopBar: some View {
        HStack(spacing: 0) {
            if presentation.showsCloseButton {
                closeButton
            }

            Spacer()

            if items.count > 1, !CarouselPageDots.showsDots(count: items.count) {
                pageCounter
            }
        }
        .padding(EdgeInsets(
            top: MeeshySpacing.smPlus,
            leading: MeeshySpacing.smPlus,
            bottom: 0,
            trailing: MeeshySpacing.smPlus
        ))
    }

    /// Le ✕ du carrousel : bouton de verre du kit au ton `deep` — le glyphe
    /// blanc reste lisible sur le média. Sa cible déborde le disque.
    private var closeButton: some View {
        MeeshyGlassButton(
            systemImage: "xmark",
            label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
            size: .s32,
            tone: .deep
        ) {
            // BUG E fix : libère le player de la slide active (URL-gated).
            if let current = Self.currentAttachment(at: carouselIndex, in: items),
               current.type == .video {
                SharedAVPlayerManager.shared.releaseInline(urlString: current.fileUrl)
            }
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                showCarousel = false
            }
        }
    }

    // MARK: - Page Counter

    /// Au-delà de sept pages, les points ne se lisent plus : un compteur.
    private var pageCounter: some View {
        Text("\(shownPage + 1) / \(items.count)")
            .font(MeeshyFont.relative(MeeshyFont.smallSize, weight: .bold, design: .monospaced))
            .foregroundStyle(Color.white)
            .padding(.horizontal, MeeshySpacing.smPlus)
            .padding(.vertical, MeeshySpacing.xs)
            .contentTransition(.numericText())
            .meeshyGlass(in: Capsule(), tone: .deep)
            .meeshyMotion(.rise, value: shownPage)
            .accessibilityLabel(CarouselPageDots.pageLabel(page: shownPage, count: items.count))
    }

    // MARK: - Carousel Page

    @ViewBuilder
    private func carouselPage(_ attachment: MessageAttachment) -> some View {
        ZStack {
            Color.black

            switch attachment.type {
            case .image:
                carouselImageCell(attachment)
            case .video:
                carouselVideoCell(attachment)
            default:
                EmptyView()
            }
        }
        .frame(height: Self.pagerHeight(items: items, width: containerWidth))
        .clipped()
        .contentShape(Rectangle())
        .modifier(CardFrankTap(onOpen: { fullscreenAttachment = attachment }, isEnabled: presentation.opensFullscreen))
        .modifier(CarouselOpenAction(enabled: presentation.opensFullscreen) { fullscreenAttachment = attachment })
        .overlay(alignment: .bottom) {
            DownloadBadgeView(
                attachment: attachment,
                accentColor: contactColor,
                messageDeliveryStatus: messageDeliveryStatus,
                onShareFile: { _ in },
                displayedURL: attachment.type == .image ? pageImage(attachment).url : nil,
                displayedImageLanded: landedImageIds.contains(attachment.id)
            )
            .padding(.bottom, MeeshySpacing.sm)
        }
        // #25138 — l'anneau d'ENVOI de cette page ; #25460 — sur le bouton lecture
        // d'une vidéo, sinon au coin, dont le bas porte les contrôles du lecteur.
        .modifier(PieceUploadOnPlayControl(
            attachment: attachment, accentColor: contactColor, deliveryStatus: messageDeliveryStatus,
            fallback: attachment.type == .video ? .topTrailing : .bottom))
        .modifier(ElasticPress(isEnabled: presentation.opensFullscreen))
        .modifier(MediaZoomAnchor(id: presentation.opensFullscreen ? MediaZoomLaw.id(.conversation, attachment.id) : nil,
                                  cornerRadius: MeeshyRadius.lg))
    }

    // MARK: - Image Cell

    /// **L'image d'une page, son badge et son préchargement lisent la MÊME adresse** (#26656) : la forme servie qui
    /// couvre la largeur du carrousel, jamais l'original. En attendant, la forme que la grille montrait déjà.
    nonisolated static func imageSource(
        for attachment: MessageAttachment, containerWidth: CGFloat, displayScale: CGFloat,
        isOnDevice: (String) -> Bool = BubbleImageSourceLaw.isOnDevice
    ) -> FeedImageSource {
        FeedImageSource
            .of(attachment, targetWidthPx: Int((containerWidth * displayScale).rounded()), isOnDevice: isOnDevice)
            .coveredFromDevice(attachment, isOnDevice: isOnDevice)
    }

    private func pageImage(_ attachment: MessageAttachment) -> FeedImageSource {
        Self.imageSource(for: attachment, containerWidth: containerWidth, displayScale: displayScale)
    }

    @ViewBuilder
    private func carouselImageCell(_ attachment: MessageAttachment) -> some View {
        if !attachment.fileUrl.isEmpty || attachment.thumbnailUrl?.isEmpty == false || attachment.thumbHash != nil {
            AnimatedAttachmentImage(mimeType: currentPageID == attachment.id ? attachment.mimeType : "",
                                    fileUrl: attachment.fileUrl, pointSize: containerWidth,
                                    byteSize: attachment.fileSize, contentMode: .fit) {
                OriginalLandingReload(fileUrl: attachment.fileUrl) { originalLanded in
                    ProgressiveCachedImage(
                        thumbHash: attachment.thumbHash,
                        source: pageImage(attachment),
                        onFullImageLoaded: { _ = landedImageIds.insert(attachment.id) },
                        reloadToken: originalLanded,
                        byteSize: attachment.fileSize
                    ) {
                        Color(hex: attachment.thumbnailColor).shimmer()
                    }
                    .aspectRatio(contentMode: .fit)
                    .frame(minWidth: 0, maxWidth: .infinity, minHeight: 0, maxHeight: .infinity)
                }
            }
        } else {
            Color(hex: attachment.thumbnailColor)
                .overlay(
                    Image(systemName: "photo")
                        .font(MeeshyFont.relative(MeeshyIconSize.xxxl))
                        .foregroundStyle(Color.white.opacity(0.4))
                        .accessibilityHidden(true)
                )
        }
    }

    // MARK: - Video Cell

    /// Même lecteur que la tuile (#8231) : trois contrôles, et le toucher de
    /// la vidéo hors contrôles ouvre le plein écran.
    private func carouselVideoCell(_ attachment: MessageAttachment) -> some View {
        VideoAvailabilityResolver(attachment: attachment) { availability, onDownload in
            MeeshyVideoPlayer(
                attachment: attachment,
                style: .inline,
                controls: .inlineMinimal,
                accentColor: contactColor,
                frame: .bubble,
                availability: availability,
                surfaceTapExpands: true,
                onDownload: onDownload,
                onExpand: {
                    guard presentation.opensFullscreen else { return }
                    fullscreenAttachment = attachment
                }
            )
        }
            .overlay(alignment: .bottom) {
                MediaConsumptionProgressBar(
                    attachmentId: attachment.id,
                    accentHex: contactColor,
                    servedConsumption: attachment.currentUserConsumption,
                    totalDuration: Double(attachment.duration ?? 0) / 1000.0)
            }
            .frame(maxWidth: .infinity, maxHeight: .infinity)
    }

    // MARK: - Prefetch

    /// Pure gate: should this attachment be prefetched? Extracted so the wiring
    /// in `prefetchAdjacentPages` (burning cellular data against 'Never'/'Wi-Fi only') is testable
    /// without spinning up the full carousel view. Sous 100 Ko, la pièce part
    /// quel que soit le réseau (#14639) ; au-delà, la politique de son type.
    nonisolated static func shouldPrefetch(
        _ attachment: MessageAttachment,
        condition: NetworkCondition,
        prefs: MediaDownloadPreferences
    ) -> Bool {
        MediaDownloadPolicyEngine.shouldAutoDownload(
            kind: attachment.type == .video ? .video : .image,
            condition: condition, prefs: prefs, byteSize: attachment.fileSize
        )
    }

    private func prefetchAdjacentPages(around index: Int) {
        let prefetchRange = max(0, index - 1)...min(items.count - 1, index + 1)
        // Respect the user's auto-download policy — mirrors
        // ConversationMediaHandler.prefetchRecentMedia. Without this gate the
        // ±1 neighbor prefetch pulled full-size media over cellular
        // regardless of the 'Never'/'Wi-Fi only' preference.
        let condition = NetworkConditionMonitor.shared.condition
        let prefs = MediaDownloadPreferencesStore.shared.preferences
        for i in prefetchRange {
            let attachment = items[i]
            guard Self.shouldPrefetch(attachment, condition: condition, prefs: prefs) else { continue }
            // BUG C fix : pour une vidéo, NE JAMAIS prefetch le body MP4 dans
            // le cache image (téléchargement complet + échec de décodage
            // UIImage). On prefetch le thumbnail uniquement ; si absent, skip.
            // Une image : l'adresse que sa page affichera, et nulle autre.
            guard let urlStr = pageImage(attachment).url else { continue }
            Task {
                _ = await CacheCoordinator.shared.images.image(
                    for: MeeshyConfig.resolveMediaURL(urlStr)?.absoluteString ?? urlStr
                )
            }
        }
    }
}

// MARK: - Les points du carrousel (#18824)

/// **Les points du carrousel : UN seul allongé, à la page visible.** Les autres
/// sont ronds ; le point allongé glisse d'une page à l'autre avec le
/// défilement. Au-delà de sept pages, les points ne se lisent plus et le
/// carrousel montre un compteur.
nonisolated enum CarouselPageDots {
    static let dotSide: CGFloat = 6
    static let longDotWidth: CGFloat = 18
    static let maxDots = 7

    static func width(of position: Int, current: Int) -> CGFloat {
        position == current ? longDotWidth : dotSide
    }

    static func showsDots(count: Int) -> Bool {
        count > 1 && count <= maxDots
    }

    /// La page de la pièce montrée, sinon l'indice reçu ; toujours bornée.
    static func page(of shownId: String?, in items: [MessageAttachment], fallback: Int) -> Int {
        if let shownId, let index = items.firstIndex(where: { $0.id == shownId }) { return index }
        return max(0, min(fallback, items.count - 1))
    }

    /// « Page 2 sur 4 », ce que VoiceOver annonce.
    static func pageLabel(page: Int, count: Int) -> String {
        String(format: String(localized: "bubble.carousel.a11y.page", defaultValue: "Page %1$lld sur %2$lld", bundle: .main),
               page + 1, count)
    }
}

/// Les points sous le carrousel. VoiceOver les lit « page 2 sur 4 » et les
/// ajuste d'un balayage vertical, comme le doigt fait défiler.
struct CarouselPageDotsView: View {
    let count: Int
    let current: Int
    let accentHex: String
    let onSelect: (Int) -> Void


    var body: some View {
        let accent = Color(hex: accentHex)
        HStack(spacing: MeeshySpacing.xs) {
            ForEach(0..<count, id: \.self) { position in
                Capsule()
                    .fill(position == current ? accent : accent.opacity(MeeshyOpacity.medium))
                    .frame(width: CarouselPageDots.width(of: position, current: current), height: CarouselPageDots.dotSide)
            }
        }
        .meeshyMotion(.rise, value: current)
        .padding(.vertical, MeeshySpacing.sm)
        .frame(maxWidth: .infinity)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(CarouselPageDots.pageLabel(page: current, count: count))
        .accessibilityAdjustableAction { direction in
            let next = direction == .increment ? current + 1 : current - 1
            guard (0..<count).contains(next) else { return }
            onSelect(next)
        }
    }
}

/// L'action VoiceOver « ouvrir » d'une page : seulement là où un toucher
/// l'ouvre aussi (le fil, jamais l'aperçu).
private struct CarouselOpenAction: ViewModifier {
    let enabled: Bool
    let open: () -> Void

    @ViewBuilder
    func body(content: Content) -> some View {
        if enabled {
            content.accessibilityAction(named: Text(String(localized: "a11y.post.media.open.hint", bundle: .main)), open)
        } else {
            content
        }
    }
}

// MARK: - L'aperçu d'appui long montre ses visuels en carrousel

private struct CarouselPresentationKey: EnvironmentKey {
    static let defaultValue: BubbleCarouselView.Presentation = .thread
}

extension EnvironmentValues {
    /// `.preview` : la cellule est rendue dans l'aperçu d'appui long, et un
    /// message à plusieurs visuels s'y montre en carrousel (#18824).
    var carouselPresentation: BubbleCarouselView.Presentation {
        get { self[CarouselPresentationKey.self] }
        set { self[CarouselPresentationKey.self] = newValue }
    }
}
