import SwiftUI
import Combine
import UIKit
import MeeshySDK

// MARK: - Image Viewer View

public struct ImageViewerView: View {
    /// La fenêtre qui porte la vue (Stage Manager, Split View) — la fenêtre clé en repli.
    @Environment(\.sceneWindowSize) var sceneWindowSize
    private var hostHeight: CGFloat { SceneWindowSize.resolve(sceneWindowSize, fallback: WindowMetrics.windowSize).height }
    public let attachment: MeeshyMessageAttachment
    public let context: MediaPlayerContext
    public var accentColor: String = MeeshyColors.brandPrimaryHex

    public var onDelete: (() -> Void)? = nil
    public var onEdit: (() -> Void)? = nil
    /// Hook paramétrique « Enregistrer » : quand fourni, le bouton save du
    /// fullscreen délègue au composant unifié de l'app au lieu du save
    /// Photos direct legacy. Nil = comportement historique (consommateurs
    /// existants intacts).
    public var onSaveRequested: (() -> Void)? = nil

    // Leaf view rendered per-bubble — do not @ObservedObject the ThemeManager
    // singleton (every published change would re-render every image bubble
    // in the scroll list). Dark/light comes reactively from the environment
    // instead (Zero Unnecessary Re-render).
    @Environment(\.colorScheme) private var colorScheme
    /// Le portillon de sortie posé par l'hôte (#9573), reposé sur ce que cette vue présente.
    @Environment(\.contentExitGate) private var exitGate
    /// Le bouclier de capture de l'hôte (#9574), reposé sur ce que cette vue présente.
    @Environment(\.isCaptureShielded) private var isCaptureShielded
    @State private var showFullscreen = false

    private var isDark: Bool { colorScheme == .dark || context.isImmersive }

    private var imageURL: URL? {
        let urlStr = attachment.fileUrl.isEmpty
            ? (attachment.thumbnailUrl ?? "")
            : attachment.fileUrl
        return urlStr.isEmpty ? nil : MeeshyConfig.resolveMediaURL(urlStr)
    }

    private var maxWidth: CGFloat {
        switch context {
        case .messageBubble: return 240
        case .composerAttachment: return 100
        case .feedPost, .storyOverlay, .fullscreen: return .infinity
        }
    }

    private var maxHeight: CGFloat {
        switch context {
        case .messageBubble: return 200
        case .composerAttachment: return 80
        case .feedPost: return 350
        case .storyOverlay, .fullscreen: return hostHeight
        }
    }

    public var isOwnMessage: Bool = false
    let imageLoader: any MediaImageLoading

    public init(attachment: MeeshyMessageAttachment, context: MediaPlayerContext,
                accentColor: String = MeeshyColors.brandPrimaryHex, isOwnMessage: Bool = false,
                imageLoader: any MediaImageLoading = CoordinatorImageLoader.images,
                onDelete: (() -> Void)? = nil, onEdit: (() -> Void)? = nil,
                onSaveRequested: (() -> Void)? = nil) {
        self.attachment = attachment; self.context = context; self.accentColor = accentColor
        self.isOwnMessage = isOwnMessage
        self.imageLoader = imageLoader
        self.onDelete = onDelete; self.onEdit = onEdit
        self.onSaveRequested = onSaveRequested
    }

    // MARK: - Body
    public var body: some View {
        ZStack(alignment: context.isEditable ? .topTrailing : .center) {
            imageContent
            overlays
        }
        .frame(maxWidth: maxWidth, maxHeight: maxHeight)
        .clipShape(RoundedRectangle(cornerRadius: context.cornerRadius))
        .contentShape(RoundedRectangle(cornerRadius: context.cornerRadius))
        .onTapGesture { openFullscreen() }
        .accessibilityAddTraits(context.isEditable ? [] : .isButton)
        .accessibilityAction(named: Text(String(localized: "media.image.open.a11y", bundle: .module))) { openFullscreen() }
        .fullScreenCover(isPresented: $showFullscreen) {
            ImageFullscreen(
                imageUrl: imageURL,
                accentColor: accentColor,
                attachmentId: isOwnMessage ? nil : attachment.id,
                imageLoader: imageLoader,
                onSaveRequested: onSaveRequested
            )
            .contentExitGate(exitGate)
            .captureShield(isCaptureShielded)
        }
    }

    private func openFullscreen() {
        guard !context.isEditable else { return }
        showFullscreen = true
        HapticFeedback.light()
    }

    // MARK: - Image Content
    @ViewBuilder
    private var imageContent: some View {
        let urlStr = attachment.fileUrl.isEmpty
            ? (attachment.thumbnailUrl ?? "")
            : attachment.fileUrl

        if !urlStr.isEmpty {
            // Pass the ThumbHash so the bubble fills in with a recognisable
            // blur the instant it appears, instead of an empty shimmer while
            // the network fetch runs.
            CachedAsyncImage(
                url: urlStr,
                targetSize: CGSize(width: 280, height: 280),
                thumbHash: attachment.thumbHash,
                imageLoader: imageLoader
            ) {
                placeholder(icon: "photo")
                    .shimmer()
            }
            .aspectRatio(contentMode: .fill)
        } else {
            placeholder(icon: "photo")
        }
    }

    // MARK: - Overlays
    @ViewBuilder
    private var overlays: some View {
        if context.showsDeleteButton, let onDelete = onDelete {
            VStack {
                HStack {
                    Spacer()
                    Button { onDelete(); HapticFeedback.light() } label: {
                        Image(systemName: "xmark.circle.fill")
                            .font(.system(size: MeeshyIconSize.lg))
                            .foregroundStyle(MeeshyColors.error)
                            .background(Circle().fill(.ultraThinMaterial).frame(width: 14, height: 14))
                    }
                    .accessibilityLabel(String(localized: "common.delete", bundle: .module))
                    .padding(MeeshySpacing.xsPlus)
                }
                Spacer()
            }
        }

        if context.isEditable, let onEdit = onEdit {
            VStack {
                Spacer()
                HStack {
                    Button { onEdit(); HapticFeedback.light() } label: {
                        HStack(spacing: MeeshySpacing.xxs) {
                            Image(systemName: "pencil")
                                .meeshyScaledFont(MeeshyIconSize.xxs, weight: .bold)
                            Text(String(localized: "media.image.edit", defaultValue: "\u{00C9}diter", bundle: .module))
                                .meeshyScaledFont(MeeshyFont.captionSize, weight: .semibold)
                        }
                        .foregroundStyle(.white)
                        .padding(.horizontal, MeeshySpacing.sm)
                        .padding(.vertical, MeeshySpacing.xs)
                        .background(Capsule().fill(MeeshyColors.mediaScrim))
                    }
                    .padding(MeeshySpacing.xsPlus)
                    Spacer()
                }
            }
        }

        if attachment.fileSize > 0, !context.isCompact, !context.isEditable {
            VStack {
                Spacer()
                HStack {
                    Spacer()
                    Text(attachment.fileSizeFormatted)
                        .meeshyScaledFont(MeeshyFont.microSize, weight: .semibold)
                        .foregroundStyle(.white)
                        .padding(.horizontal, MeeshySpacing.xs)
                        .padding(.vertical, MeeshySpacing.xxs)
                        .background(Capsule().fill(MeeshyColors.mediaScrim))
                        .padding(MeeshySpacing.xsPlus)
                }
            }
        }
    }

    // MARK: - Placeholder
    private func placeholder(icon: String) -> some View {
        Rectangle()
            .fill(MeeshyColors.surfaceFill(isDark: isDark))
            .overlay(
                Image(systemName: icon)
                    .font(.system(size: context.isCompact ? 22 : 28))
                    .foregroundColor(isDark ? .white.opacity(0.2) : .black.opacity(0.12))
            )
            .frame(height: context == .composerAttachment ? 80 : (context.isCompact ? 160 : 200))
    }
}

// MARK: - Image Fullscreen View

public struct ImageFullscreen: View {
    public let imageUrl: URL?
    public let accentColor: String
    public var caption: String? = nil
    public var mentionDisplayNames: [String: String]? = nil
    public var attachmentId: String? = nil
    let imageLoader: any MediaImageLoading
    /// Hook paramétrique « Enregistrer » — délègue au composant unifié de
    /// l'app quand fourni ; nil = save Photos direct legacy.
    public var onSaveRequested: (() -> Void)? = nil

    @Environment(\.dismiss) private var dismiss
    /// Le portillon de sortie posé par l'hôte (#9573) : fermé, l'enregistrement ne fait rien.
    @Environment(\.contentExitGate) private var exitGate
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    /// La loi de zoom de toutes les images plein écran (`MediaZoomState`, #21858).
    @State private var zoom = MediaZoomState()
    /// La traîne de fermeture, vers le BAS seulement — la loi de
    /// `FullscreenImageView` (`FullscreenDismissDrag`).
    @State private var dismissDrag: CGFloat = 0
    // #10930 : on entre sans chrome ; tout toucher le pose par-dessus l'image.
    @State private var showControls = false
    @State private var saveState: SaveState = .idle
    @State private var viewStartTime: Date?

    private nonisolated enum SaveState: Equatable, Sendable {
        case idle, saving, saved, failed
    }

    public init(imageUrl: URL?, accentColor: String, caption: String? = nil,
                mentionDisplayNames: [String: String]? = nil, attachmentId: String? = nil,
                imageLoader: any MediaImageLoading = CoordinatorImageLoader.images,
                onSaveRequested: (() -> Void)? = nil) {
        self.imageUrl = imageUrl; self.accentColor = accentColor
        self.caption = caption; self.mentionDisplayNames = mentionDisplayNames
        self.attachmentId = attachmentId
        self.imageLoader = imageLoader
        self.onSaveRequested = onSaveRequested
    }

    private var motionReduced: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    private func toggleControls() {
        meeshyWithMotion(.rise, reduceMotion: motionReduced) { showControls.toggle() }
    }

    public var body: some View {
        ZStack {
            Color.black.ignoresSafeArea()
                .meeshyTapAction(label: String(localized: "media.controls.toggle.a11y", bundle: .module)) { toggleControls() }

            if let url = imageUrl {
                // autoLoad: true — l'ouverture en plein écran est une intention
                // explicite qui prime sur la politique réseau ambiante (contrat
                // §14.1) : sans cela, Low Data Mode / Wi-Fi seul laisse un
                // spinner infini alors que l'utilisateur a demandé l'image.
                CachedAsyncImage(url: url.absoluteString, autoLoad: true, imageLoader: imageLoader) {
                    ProgressView().tint(.white)
                }
                .aspectRatio(contentMode: .fit)
                .scaleEffect(zoom.scale)
                .offset(x: zoom.offset.width, y: zoom.offset.height + dismissDrag)
                .simultaneousGesture(
                    // MagnificationGesture (iOS 13+) au lieu de MagnifyGesture (iOS 17+).
                    MagnificationGesture()
                        .onChanged { value in zoom = zoom.pinching(value) }
                        .onEnded { _ in
                            meeshyWithMotion(.rise, reduceMotion: motionReduced) { zoom = zoom.pinchEnded() }
                        }
                )
                .simultaneousGesture(dragGesture)
                .meeshyNamedTapAction(String(localized: "media.image.zoom.toggle.a11y", bundle: .module), count: 2) {
                    meeshyWithMotion(.rise, reduceMotion: motionReduced) { zoom = zoom.doubleTapped() }
                }
                .meeshyNamedTapAction(String(localized: "media.controls.toggle.a11y", bundle: .module)) { toggleControls() }
            }

            if showControls {
                VStack {
                    FullscreenTopBar(onClose: { dismiss() }) {
                        ContentExitGated { saveButton }
                    }
                    Spacer()

                    if let caption {
                        MessageTextRenderer.render(
                            caption,
                            fontSize: 14,
                            color: .white,
                            // Visionneuse plein écran TOUJOURS sombre → variantes dark figées.
                            mentionColor: MeeshyColors.mentionColor(isDark: true),
                            hashtagColor: MeeshyColors.hashtagColor(isDark: true),
                            accentColor: Color(hex: accentColor),
                            mentionDisplayNames: mentionDisplayNames
                        )
                        .multilineTextAlignment(.center)
                        .fixedSize(horizontal: false, vertical: true)
                        .padding(.horizontal, MeeshySpacing.lg)
                        .padding(.vertical, MeeshySpacing.md)
                        .meeshyGlass(in: Rectangle())
                        .tint(Color(hex: accentColor))
                    }
                }
                .meeshyTransition(.opacity)
            }
        }
        .statusBarHidden(true)
        .onAppear { viewStartTime = Date() }
        .onDisappear { reportImageViewed() }
        .settling($saveState, to: .idle, after: .seconds(2), animation: .default, when: { $0 == .saved || $0 == .failed })
    }

    /// Agrandie, l'image se déplace sous le doigt ; à sa taille, le doigt la
    /// tire vers le BAS pour la fermer, et la relâcher la repose.
    private var dragGesture: some Gesture {
        DragGesture()
            .onChanged { value in
                if zoom.isTransformed {
                    zoom = zoom.panning(value.translation)
                } else {
                    dismissDrag = max(0, value.translation.height)
                }
            }
            .onEnded { value in
                if zoom.isTransformed {
                    zoom = zoom.panEnded()
                } else if FullscreenDismissDrag.shouldDismiss(
                    translation: value.translation.height, predictedEnd: value.predictedEndTranslation.height
                ) {
                    dismiss()
                } else {
                    meeshyWithMotion(.rise, reduceMotion: motionReduced) { dismissDrag = 0 }
                }
            }
    }

    /// Pendant l'enregistrement, le disque GARDE sa forme (anneau dedans).
    @ViewBuilder
    private var saveButton: some View {
        if saveState == .saving {
            FullscreenChromeDisc(systemImage: saveGlyph, isBusy: true)
                .accessibilityElement()
                .accessibilityLabel(String(localized: "common.save", defaultValue: "Enregistrer", bundle: .module))
        } else {
            FullscreenChromeButton(
                systemImage: saveGlyph,
                label: isInAlbum && saveState == .idle
                    ? PhotoAlbumSaveFeedback.alreadyInAlbumMessage
                    : String(localized: "common.save", defaultValue: "Enregistrer", bundle: .module)
            ) {
                exitGate.perform {
                    if let onSaveRequested {
                        onSaveRequested()
                    } else {
                        saveToPhotos()
                    }
                }
            }
            .disabled(saveState == .saved)
        }
    }

    private var saveGlyph: String {
        switch saveState {
        case .idle: return isInAlbum ? FullscreenChromeSymbol.saved : FullscreenChromeSymbol.save
        case .saving: return FullscreenChromeSymbol.save
        case .saved: return FullscreenChromeSymbol.saved
        case .failed: return FullscreenChromeSymbol.close
        }
    }

    /// Déjà dans l'album Meeshy (#10370) : lu au registre, dès le premier rendu.
    private var isInAlbum: Bool {
        PhotoAlbumSaveFeedback.isInAlbum(attachmentId: attachmentId)
    }

    private func reportImageViewed() {
        guard let attId = attachmentId, let start = viewStartTime else { return }
        let viewedMs = Int(Date().timeIntervalSince(start) * 1000)
        guard viewedMs >= 500 else { return }
        var body = AttachmentStatusBody(
            action: "viewed", playPositionMs: 0, durationMs: viewedMs, complete: true
        )
        body.wasZoomed = zoom.isTransformed
        AttachmentStatusReporter.report(attachmentId: attId, body: body)
    }

    private func saveToPhotos() {
        guard exitGate.mayLeave(), let url = imageUrl else { return }
        saveState = .saving
        HapticFeedback.light()
        Task {
            let outcome = await saveAsReceived(url)
            let saved = outcome.isInAlbum
            if outcome == .alreadyPresent { PhotoAlbumSaveFeedback.announceAlreadyInAlbum() }
            if outcome == .saved, let attId = attachmentId {
                let body = AttachmentStatusBody(action: "downloaded", playPositionMs: 0, durationMs: 0, complete: true)
                AttachmentStatusReporter.report(attachmentId: attId, body: body)
            }
            await MainActor.run {
                // Le rebond FRANC : l'enregistrement se confirme.
                meeshyWithMotion(.morph, reduceMotion: motionReduced) {
                    saveState = saved ? .saved : .failed
                }
                if saved { HapticFeedback.success() } else { HapticFeedback.error() }
            }
        }
    }

    /// Enregistre l'image TELLE QU'ELLE A ÉTÉ REÇUE, sans marque.
    ///
    /// Les octets viennent du cache partagé : ils sont presque toujours déjà
    /// résidents (la bulle vient de les afficher), donc pas d'aller-retour
    /// réseau redondant, et ça marche hors ligne. `PhotoLibraryManager` gate
    /// sur l'autorisation add-only (l'app porte `NSPhotoLibraryAddUsageDescription`),
    /// donc un refus se résout en `false` plutôt qu'en crash.
    ///
    /// **Aucun filigrane ici, et ce n'est pas un oubli.** Ce chemin direct n'est
    /// emprunté que lorsque l'hôte ne fournit PAS `onSaveRequested` — c'est-à-dire
    /// depuis les deux surfaces de CONVERSATION (la bulle, l'aperçu plein écran
    /// d'un média de fil). Or la directive porteur du 2026-09-12, qui supplante
    /// celle du 2026-08-12 (« un média qui quitte Meeshy porte sa marque »),
    /// réserve la marque aux œuvres COMPOSÉES — story enregistrée ou exportée,
    /// scène de post, scène de réel — et l'interdit sur les originaux d'une
    /// conversation. Marquer ici, c'était appliquer l'ancienne règle sous la
    /// nouvelle, à l'endroit exact qu'elle vise.
    ///
    /// La règle elle-même reste app-side (`MediaSaveBranding`, `MediaOrigin`) :
    /// cette vue ne décide rien, elle sert des octets déjà qualifiés par le seul
    /// chemin qui puisse l'atteindre.
    @MainActor
    private func saveAsReceived(_ url: URL) async -> PhotoLibrarySaveOutcome {
        // Le fichier du cache part PAR RÉFÉRENCE : rien n'est relu ni décodé (#9685).
        // Dédoublonné par l'empreinte du contenu (#10370).
        if let onDisk = CacheCoordinator.imageLocalFileURL(for: url.absoluteString) {
            return await PhotoLibraryManager.shared.addImageFile(at: onDisk, alias: attachmentId)
        }
        guard let data = await Self.receivedBytes(for: url, using: imageLoader) else {
            return .failed
        }
        return await PhotoLibraryManager.shared.addImage(data, alias: attachmentId)
    }

    static func receivedBytes(for url: URL, using loader: any MediaImageLoading) async -> Data? {
        try? await loader.data(for: url.absoluteString)
    }
}
