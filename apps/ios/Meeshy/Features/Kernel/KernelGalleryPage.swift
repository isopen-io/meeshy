import MeeshySDK
import MeeshyUI
import SwiftUI

/// Une page ouverte : le contenu en clair, en mémoire, et l'image décodée à la taille de l'écran. Une vidéo se lit à mesure
/// (#26933) : elle n'a pas de `data`.
struct KernelGalleryContent {
    var data: Data?
    var picture: UIImage?
    var video: KernelStreamedContent?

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
    /// L'échec d'une page encore voisine : personne ne l'a vu, elle se relit d'elle-même en arrivant sous les yeux.
    @State private var failedAhead = false
    @State private var attempt = 0
    @State private var progress: Double?
    /// L'attente dure assez pour se dire, et seulement sous les yeux : ce qui est déjà sur l'iPhone s'ouvre sans rien montrer.
    @State private var waits = false
    @State private var zoom = MediaZoomState()
    @State private var drag: CGFloat = 0
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    private struct Reading: Equatable { let wanted: Bool; let attempt: Int }

    private var isActive: Bool { distance == 0 }
    private var isWanted: Bool {
        KernelGalleryRule.loads(isActive: isActive, distance: distance, openingSize: KernelGalleryRule.openingSize(
            mimeType: entry.manifest.mimeType, plainSize: entry.manifest.plainSize))
    }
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
                if content == nil, failed || waits { transfer(over: stage) }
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
        .task(id: Reading(wanted: isWanted, attempt: attempt)) { await read() }
        .adaptiveOnChange(of: isActive && failedAhead, initial: true) { _, again in if again { attempt += 1 } }
        .task(id: isActive && content != nil) { await shown() }
        .task(id: isActive && content == nil && !failed) {
            waits = false
            guard isActive, content == nil, !failed, await cancellableSleep(for: KernelViewerCopy.patience) else { return }
            waits = true
        }
        .adaptiveOnChange(of: video.isBroken) { _, broken in
            guard broken, content != nil else { return }
            let failure = video.failure
            video.unmount(key: key)
            drop()
            refuse()
            if let failure { model.handle(failure) }
        }
        .adaptiveOnChange(of: isActive) { _, active in if !active { rest() } }
        .holdsSharedVideoInFullscreen(key, isHolding: isActive && kind == .video)
        .onDisappear {
            video.unmount(key: key)
            drop()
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
            if isActive, let data = content?.data {
                KernelSoundPlayer(data: data, manifest: entry.manifest).environment(\.colorScheme, .dark)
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

    /// Le même contrôle que la visionneuse des documents : l'anneau qui avance et dit qu'il télécharge, puis ↻. Sur une photo dont
    /// l'aperçu est là, il se range en bas et laisse passer les doigts : elle se manipule déjà.
    private func transfer(over stage: MediaStageFraming.Result) -> some View {
        let yields = kind == .image && poster != nil
        return transfer
            .frame(width: stage.frame.width, height: stage.frame.height, alignment: yields ? .bottom : .center)
            .allowsHitTesting(failed)
    }

    private var transfer: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyMediaTransferControl(state: failed ? .failed : .downloading(progress: progress), isPlayable: false,
                                       size: .s48, tone: .deep,
                                       onRetry: { attempt += 1 })
                .accessibilityIdentifier("kernel.gallery.transfer")
            KernelReceivedText(failed: failed, progress: progress, plainSize: entry.manifest.plainSize)
                .foregroundStyle(MeeshyColors.mediaChromeForeground)
                .padding(.horizontal, MeeshySpacing.smPlus)
                .padding(.vertical, MeeshySpacing.xs)
                .meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.md, style: .continuous), tone: .deep)
                .accessibilityElement(children: .combine)
                .accessibilityIdentifier("kernel.gallery.transfer.words")
        }
        .padding(MeeshySpacing.xl)
    }

    // MARK: - Le contenu

    private func read() async {
        guard isWanted else {
            drop()
            progress = nil
            return
        }
        guard content == nil else { return }
        failed = false
        failedAhead = false
        progress = nil
        do {
            if kind == .video { return try await readVideo() }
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

    /// Son en-tête et son index suffisent à la jouer ; le reste arrive pendant qu'on regarde.
    private func readVideo() async throws {
        let opened = try await model.stream(of: entry)
        do {
            try await opened.prepare { progress = $0 }
            try Task.checkCancellation()
        } catch {
            await opened.close()
            throw error
        }
        content = KernelGalleryContent(video: opened)
    }

    private func drop() {
        if let video = content?.video { Task { await video.close() } }
        content = nil
    }

    private func refuse() {
        failed = true
        failedAhead = !isActive
        if isActive { UIAccessibility.post(notification: .announcement, argument: KernelViewerCopy.failed) }
    }

    private func shown() async {
        guard isActive, let content else { return }
        if let data = content.data { onOpened(data) }
        guard let opened = content.video else { return }
        guard video.mount(opened, key: key, plays: true) else {
            drop()
            return refuse()
        }
        await KernelMissingReading(model: model, entry: entry).read(opened)
        await opened.fill()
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
