import MeeshySDK
import MeeshyUI
import SwiftUI

/// Une page ouverte : le contenu en clair, en mémoire, et l'image décodée à la taille de l'écran.
struct KernelGalleryContent {
    let data: Data
    let picture: UIImage?

    /// Décodée hors du fil principal : une photo de 48 Mpx ne tient pas entière en mémoire, trois pages encore moins.
    @concurrent nonisolated static func decoded(_ data: Data) async -> UIImage? {
        ImageDownsampler.thumbnail(data: data, maxPixelSize: 3_072, decodeImmediately: true).map { UIImage(cgImage: $0) }
    }
}

/// **Une page de la galerie du Kernel** (#26894) : photo, vidéo ou son, avec le cadre et les gestes de la galerie des
/// conversations. Loin de l'écran, elle rend ses octets ; une vidéo ou un son ne joue que sous les yeux.
struct KernelGalleryPage: View {
    let model: KernelVaultModel
    let entry: KernelEntry
    let distance: Int
    let stage: MediaStageFraming.Result
    let presentation: StagePresentation
    let label: String
    /// Le contenu de la page montrée, que l'envoi et l'export ne relisent pas.
    let onOpened: (Data) -> Void
    let onEnterStage: (StageEntry) -> Void
    let onDismiss: () -> Void

    @StateObject private var video = KernelHeldVideo()
    @State private var content: KernelGalleryContent?
    @State private var failed = false
    @State private var attempt = 0
    @State private var progress: Double?
    @State private var zoom = MediaZoomState()
    @State private var drag: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private struct Reading: Equatable { let wanted: Bool; let attempt: Int }

    private var isActive: Bool { distance == 0 }
    private var kind: AttachmentKind { entry.galleryPiece.kind }
    private var key: String { KernelHeldVideo.key(entry.id) }
    private var isTransformed: Bool { zoom.scale > 1 || zoom.isZoomed }
    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var poster: UIImage? { KernelThumbnailCache.shared.image(for: entry.id) }

    var body: some View {
        FittedMediaStage(stage: stage) { stage in
            ZStack {
                Color.black
                piece(stage)
                if content == nil { transfer }
                if kind == .video, isActive, content != nil {
                    MediaStageSeekZones(size: stage.frame, onSingleTap: { onEnterStage(.tap) }) { point in
                        MediaStageSeekAction.apply(at: point, in: stage.frame, manager: .shared)
                    }
                }
            }
            .frame(width: stage.frame.width, height: stage.frame.height)
            .clipShape(RoundedRectangle(cornerRadius: stage.cornerRadius, style: .continuous))
        }
        .offset(y: drag)
        .contentShape(Rectangle())
        .gesture(stageDrag, including: isActive && !isTransformed ? .all : .subviews)
        .gesture(longPress, including: MediaStageGestures.longPressArmed(isActive: isActive, isTransformed: isTransformed) ? .all : .subviews)
        .modifier(KernelGalleryTaps(zooms: kind == .image, onZoom: toggleZoom, onStage: { onEnterStage(.tap) }))
        .pagerSwipeLocked(isActive && isTransformed)
        .task(id: Reading(wanted: KernelGalleryRule.loads(isActive: isActive, distance: distance, plainSize: entry.manifest.plainSize),
                          attempt: attempt)) { await read() }
        .task(id: isActive && content != nil) { shown() }
        .adaptiveOnChange(of: isActive) { _, active in if !active { rest() } }
        .holdsSharedVideoInFullscreen(key, isHolding: isActive && kind == .video)
        .onDisappear {
            video.unmount(key: key)
            content = nil
        }
    }

    @ViewBuilder private func piece(_ stage: MediaStageFraming.Result) -> some View {
        switch kind {
        case .video:
            KernelHeldVideoSurface(key: key, poster: poster)
                .accessibilityElement(children: .ignore)
                .accessibilityLabel(label)
                .accessibilityAddTraits(.startsMediaSession)
        case .audio:
            // Son lecteur tient son propre moteur : il ne se monte que sur la page montrée, et la quitter le coupe.
            if isActive, let content {
                KernelSoundPlayer(data: content.data, manifest: entry.manifest).environment(\.colorScheme, .dark)
            } else if !isActive {
                MeeshyMedallion(systemImage: KernelCategoryLabel.icon(.audio), size: .s96).accessibilityHidden(true)
            }
        default:
            if let image = content?.picture ?? poster {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
                    .frame(width: stage.media.width, height: stage.media.height)
                    .scaleEffect(zoom.scale)
                    .offset(zoom.offset)
                    .gesture(pinch, including: isActive ? .all : .none)
                    .highPriorityGesture(pan, including: isActive && zoom.isZoomed ? .all : .none)
                    .accessibilityLabel(label)
                    .accessibilityAddTraits(.isImage)
            }
        }
    }

    /// Le même contrôle que la visionneuse des documents : l'anneau qui avance, puis ↻.
    private var transfer: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyMediaTransferControl(state: failed ? .failed : .downloading(progress: progress), isPlayable: false,
                                       caption: MediaFormat.bytes(Int64(entry.manifest.plainSize)), size: .s48, tone: .deep,
                                       onRetry: { attempt += 1 })
                .accessibilityIdentifier("kernel.gallery.transfer")
            if failed {
                Text(KernelViewerCopy.failed)
                    .font(.footnote)
                    .foregroundStyle(MeeshyColors.mediaChromeForeground)
                    .multilineTextAlignment(.center)
            }
        }
        .padding(MeeshySpacing.xl)
    }

    // MARK: - Le contenu

    private func read() async {
        guard KernelGalleryRule.loads(isActive: isActive, distance: distance, plainSize: entry.manifest.plainSize) else {
            content = nil
            progress = nil
            return
        }
        guard content == nil else { return }
        failed = false
        progress = nil
        do {
            let data = try await model.content(of: entry) { progress = $0 }
            let picture = kind == .image ? await KernelGalleryContent.decoded(data) : nil
            guard !Task.isCancelled else { return }
            guard kind != .image || picture != nil else { return refuse() }
            content = KernelGalleryContent(data: data, picture: picture)
            await model.readMissing(of: entry, from: data)
        } catch {
            guard !Task.isCancelled else { return }
            refuse()
            if isActive { model.handle(error) }
        }
    }

    private func refuse() {
        failed = true
        if isActive { UIAccessibility.post(notification: .announcement, argument: KernelViewerCopy.failed) }
    }

    private func shown() {
        guard isActive, let content else { return }
        onOpened(content.data)
        guard kind == .video else { return }
        if !video.mount(content.data, mimeType: entry.manifest.mimeType, key: key, plays: true) {
            self.content = nil
            refuse()
        }
    }

    private func rest() {
        video.unmount(key: key)
        zoom = MediaZoomState()
        drag = 0
    }

    // MARK: - Les gestes

    private var pinch: some Gesture {
        MagnificationGesture()
            .onChanged { zoom = zoom.pinching($0) }
            .onEnded { _ in meeshyWithMotion(.rise, reduceMotion: reduceMotion) { zoom = zoom.pinchEnded() } }
    }

    private var pan: some Gesture {
        DragGesture(minimumDistance: 1)
            .onChanged { zoom = zoom.panning($0.translation) }
            .onEnded { _ in zoom = zoom.panEnded() }
    }

    private func toggleZoom() {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { zoom = zoom.doubleTapped() }
    }

    private func outcome(_ translation: CGSize) -> MediaStageGestures.DragOutcome {
        MediaStageGestures.resolveDrag(translation: translation, presentation: presentation,
                                       threshold: FullscreenChromeMetrics.dismissDragThreshold)
    }

    private var stageDrag: some Gesture {
        DragGesture(minimumDistance: 30)
            .onChanged { value in
                if outcome(value.translation) != .ignored { drag = value.translation.height }
            }
            .onEnded { value in
                let result = outcome(value.translation)
                guard result != .dismisses else { return onDismiss() }
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { drag = 0 }
                if result == .entersFull { onEnterStage(.swipeUp) }
            }
    }

    private var longPress: some Gesture {
        LongPressGesture(minimumDuration: 0.4, maximumDistance: 10).onEnded { _ in onEnterStage(.longPress) }
    }
}

/// Le double tap n'agrandit qu'une photo ; ailleurs, le simple n'attend pas le second.
private struct KernelGalleryTaps: ViewModifier {
    let zooms: Bool
    let onZoom: () -> Void
    let onStage: () -> Void

    @ViewBuilder func body(content: Content) -> some View {
        if zooms {
            content
                .onTapGesture(count: 2, perform: onZoom)
                .onTapGesture(perform: onStage)
                .accessibilityAction(named: Text(String(localized: "a11y.main.gallery.zoomToggle", bundle: .main))) { onZoom() }
                .accessibilityAction(named: Self.fullScreen) { onStage() }
        } else {
            content
                .onTapGesture(perform: onStage)
                .accessibilityAction(named: Self.fullScreen) { onStage() }
        }
    }

    private static var fullScreen: Text { Text(String(localized: "a11y.post.media.open.hint", bundle: .main)) }
}
