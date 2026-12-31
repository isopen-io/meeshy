import MeeshySDK
import MeeshyUI
import SwiftUI

/// **La galerie du Kernel** (#26894) : photos, vidéos et sons ouverts par le même code se parcourent d'un glissement, dans
/// le plateau, la pellicule et le lecteur de la galerie des conversations. Rien ne s'écrit en clair sur le disque. En mode
/// choisir, « Envoyer » remet le contenu déjà ouvert, sans confirmation (#23822).
struct KernelGalleryView: View {
    let model: KernelVaultModel
    var onSend: ((KernelEntry, Data?) -> Void)?
    @State private var pages: [KernelEntry]
    @State private var current: String?
    @State private var opened: (id: String, data: Data)?
    @State private var presentation: StagePresentation
    @State private var viewport: CGSize = .zero
    @State private var measuredInsets: EdgeInsets?
    @State private var activeKey = SharedAVPlayerManager.shared.activeURL
    @State private var isPlaying = SharedAVPlayerManager.shared.isPlaying
    @State private var fade = FullscreenPlayPauseFade()
    @State private var exporting: KernelExport?
    @State private var confirmsDelete = false
    @State private var refusal: String?
    private let engine = SharedAVPlayerManager.shared
    @Environment(\.dismiss) private var dismiss
    @Environment(\.mediaZoomFocus) private var zoomFocus
    @Environment(\.sceneSafeAreaInsets) private var sceneInsets
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion

    init(model: KernelVaultModel, opening: KernelGalleryOpening, onSend: ((KernelEntry, Data?) -> Void)? = nil) {
        self.model = model
        self.onSend = onSend
        _pages = State(initialValue: opening.pages)
        _current = State(initialValue: opening.id)
        // Pour choisir, « Envoyer » se voit dès l'entrée ; pour regarder, le média prend tout l'écran.
        _presentation = State(initialValue: onSend == nil
            ? MediaStageVeil.entryPresentation(voiceOverRunning: UIAccessibility.isVoiceOverRunning) : .carded)
    }

    private var reduceMotion: Bool { MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion) }
    private var index: Int { pages.firstIndex { $0.id == current } ?? 0 }
    private var entry: KernelEntry? { pages.indices.contains(index) ? pages[index] : nil }
    private var openedData: Data? { opened?.id == current ? opened?.data : nil }
    private var playsVideo: Bool { entry.map { activeKey == KernelHeldVideo.key($0.id) } ?? false }

    private var corridors: MediaStageFraming.Corridors {
        let insets = GallerySafeArea.resolve(published: sceneInsets, measured: measuredInsets)
        return MediaGalleryStage.corridors(safeTop: insets.top, safeBottom: insets.bottom, attachments: pages.map(\.galleryPiece))
    }

    var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
                .modifier(GalleryMeasurement(viewport: $viewport, safeArea: $measuredInsets))
            pager
            playPause
            if presentation.showsPlateau { plateau.transition(.opacity) }
        }
        .statusBarHidden(true)
        .environment(\.isCaptureShielded, true)
        .modifier(KernelExportFlow(asked: $exporting))
        .alert(KernelHomeCopy.deleteQuestion(1), isPresented: $confirmsDelete) {
            Button(KernelHomeCopy.delete, role: .destructive) { Task { await delete() } }
            Button(KernelHomeCopy.cancel, role: .cancel) {}
        }
        .modifier(KernelRefusalAlert(message: $refusal))
        .onReceive(engine.$activeURL) { activeKey = $0 }
        .onReceive(engine.$isPlaying) { isPlaying = $0 }
        .adaptiveOnChange(of: isPlaying) { _, now in fade = fade.playback(isPlaying: now) }
        .task(id: fade) {
            guard let delay = fade.fadeDelay, await cancellableSleep(for: .seconds(delay)) else { return }
            meeshyWithMotion(.rise, reduceMotion: reduceMotion) { fade = fade.fading() }
        }
        .onAppear { zoomFocus?.show(current) }
        .adaptiveOnChange(of: current) { _, now in
            opened = nil
            zoomFocus?.show(now)
        }
        .onDisappear { opened = nil }
        .dismissOnEscape { dismiss() }
        .modifier(KernelPrivacyShield())
    }

    private var pager: some View {
        AdaptiveHorizontalPager(items: pages, currentPageID: $current, fillVertical: true, paging: .fingerTracking) { rank, entry in
            let distance = rank - index
            if GalleryRenderWindow.buildsPage(distance: distance) {
                KernelGalleryPage(model: model, entry: entry, distance: distance, stage: stage(of: entry), presentation: presentation,
                                  label: label(of: entry, at: rank), onOpened: { opened = (entry.id, $0) },
                                  onEnterStage: enter, onDismiss: { dismiss() })
            } else {
                Color.black
            }
        }
        .padding(.top, MediaGalleryStage.topInset(presentation: presentation, corridors: corridors))
        .padding(.bottom, MediaGalleryStage.bottomInset(presentation: presentation, corridors: corridors))
        .ignoresSafeArea()
    }

    private func stage(of entry: KernelEntry) -> MediaStageFraming.Result {
        let piece = entry.galleryPiece
        return MediaGalleryStage.resolve(viewport: MediaGalleryStage.viewport(measured: viewport, window: DeviceLayout.windowSize),
                                         mediaRatio: MediaGalleryStage.ratio(of: piece), presentation: presentation.framing,
                                         corridors: corridors, kind: piece.kind)
    }

    private func label(of entry: KernelEntry, at rank: Int) -> String {
        let position = String(format: String(localized: "gallery.position", defaultValue: "Média %1$d sur %2$d", bundle: .main),
                              rank + 1, pages.count)
        return [entry.manifest.shownName, position].joined(separator: ", ")
    }

    /// Le voile et la lecture suivent la même loi que la galerie des conversations.
    private func enter(_ door: StageEntry) {
        if door == .tap { fade = fade.tappingMedia() }
        if playsVideo {
            switch StagePresentation.transportIntent(for: door, from: presentation) {
            case .none: break
            case .pause: engine.pause()
            case .togglePlayback: engine.isPlaying ? engine.pause() : engine.play()
            }
        }
        StageEntryFeedback.feel(door)
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { presentation = presentation.after(door) }
    }

    @ViewBuilder private var playPause: some View {
        if playsVideo {
            VideoTransportControls(manager: engine, accentColor: MeeshyColors.brandPrimaryHex, controls: [.playPause],
                                   placement: .center, centerOpacity: 0.55, centerVisible: fade.isVisible)
        }
    }

    // MARK: - Le plateau

    private var plateau: some View {
        VStack(spacing: 0) {
            topBar
            Spacer(minLength: 0)
            if playsVideo {
                HStack {
                    Spacer()
                    VideoTransportControls(manager: engine, accentColor: MeeshyColors.brandPrimaryHex, controls: [.mute], placement: .rail)
                }
                .padding(.horizontal, MediaGalleryStage.topCorridorInset)
            }
            if corridors.transport > 0 {
                Group {
                    if playsVideo {
                        VideoTransportControls(manager: engine, accentColor: MeeshyColors.brandPrimaryHex, controls: [.scrubber],
                                               placement: .corridor)
                    } else {
                        Color.clear
                    }
                }
                .frame(height: corridors.transport)
            }
            if corridors.rail > 0 {
                ConversationMediaFilmstrip(attachments: pages.map(\.galleryPiece), currentPageID: $current,
                                           accentColor: MeeshyColors.brandPrimaryHex,
                                           containerWidth: viewport.width > 0 ? viewport.width : nil,
                                           heldPicture: { KernelThumbnailCache.shared.image(for: $0) })
            }
        }
        .padding(.top, corridors.safeTop)
        .padding(.bottom, corridors.safeBottom)
        .ignoresSafeArea()
    }

    private var topBar: some View {
        HStack(spacing: MeeshySpacing.sm) {
            FullscreenCloseButton(tone: .onMedia) { dismiss() }
            VStack(spacing: MeeshySpacing.xxs) {
                if let entry {
                    Text(entry.manifest.shownName).font(.subheadline.weight(.semibold)).truncationMode(.middle)
                    Text(entry.row.isDeposit ? KernelDepositCopy.addedWithoutCode : KernelEntryDetail.text(entry.manifest))
                        .font(.caption).foregroundStyle(MeeshyColors.mediaChromeTertiary)
                }
            }
            .lineLimit(1)
            .foregroundStyle(MeeshyColors.mediaChromeForeground)
            .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            .frame(maxWidth: .infinity)
            .accessibilityElement(children: .combine)
            if let onSend, let entry {
                MeeshyButton(KernelHomeCopy.send, size: .s44) { onSend(entry, openedData) }
                    .dynamicTypeSize(...DynamicTypeSize.xxxLarge)
            } else {
                menu
            }
        }
        .padding(.horizontal, MediaGalleryStage.topCorridorInset)
        .frame(height: MediaGalleryStage.topCorridorHeight)
    }

    private var menu: some View {
        FullscreenMoreMenu(tone: .onMedia) {
            if playsVideo {
                Section { VideoPlaybackMenuItems(manager: engine, controls: [.speed, .loop]) }
            }
            if model.allowsExport {
                Button(KernelExportCopy.export, systemImage: "square.and.arrow.up") {
                    guard let entry else { return }
                    exporting = KernelExport([entry], from: model, data: openedData)
                }
            }
            if entry?.isUnderWay != true {
                Button(KernelHomeCopy.delete, systemImage: "trash", role: .destructive) { confirmsDelete = true }
            }
        }
    }

    /// Supprimée, la page laisse sa place à la suivante ; refusée, elle reste et dit pourquoi.
    private func delete() async {
        guard let entry else { return }
        guard await model.deletes(entry) else { return refusal = model.lastError }
        guard let next = KernelGalleryRule.page(afterRemoving: entry.id, from: pages.map(\.id)) else { return dismiss() }
        if current == entry.id { current = next }
        pages.removeAll { $0.id == entry.id }
    }
}
