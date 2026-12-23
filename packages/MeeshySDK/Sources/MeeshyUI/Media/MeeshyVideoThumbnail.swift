import SwiftUI
import AVFoundation
import MeeshySDK
import os

// MARK: - Meeshy Video Thumbnail
//
// Static video preview. NO `AVPlayer` instantiated. Uses (in order):
//   1. Attachment thumbnail URL (cached image via `ProgressiveCachedImage`)
//   2. Thumbnail extracted from a partial-range HTTP GET + AVAssetImageGenerator,
//      persisted into `CacheCoordinator.thumbnails`
//   3. `attachment.thumbnailColor` placeholder gradient
//
// Use in lists / grids / chips where playback is delegated : mini reply
// chip, composer attachment preview, profile media grid, overflow tile,
// carousel slides that aren't currently visible (memory eviction).

/// Static, cached video poster image with optional play + duration badges.
public struct MeeshyVideoThumbnail: View {

    // MARK: - Inputs (attachment-driven API)

    public let attachment: MeeshyMessageAttachment?
    public let videoUrlString: String
    public let accentColor: String
    public let thumbnailColor: String
    public let durationFormatted: String?
    public var showPlayBadge: Bool
    public var showDurationBadge: Bool
    public var cornerRadius: CGFloat
    public var onTap: (() -> Void)?
    let imageLoader: any MediaImageLoading

    @State private var thumbnail: UIImage?
    @State private var isLoading = false

    // MARK: - Attachment-driven init (preferred)

    public init(
        attachment: MeeshyMessageAttachment,
        accentColor: String,
        showPlayBadge: Bool = true,
        showDurationBadge: Bool = true,
        cornerRadius: CGFloat = 0,
        imageLoader: any MediaImageLoading = CoordinatorImageLoader.thumbnails,
        onTap: (() -> Void)? = nil
    ) {
        self.imageLoader = imageLoader
        self.attachment = attachment
        self.videoUrlString = attachment.fileUrl
        self.accentColor = accentColor
        self.thumbnailColor = attachment.thumbnailColor
        self.durationFormatted = attachment.duration.map { MediaFormat.duration($0 / 1000) }
        self.showPlayBadge = showPlayBadge
        self.showDurationBadge = showDurationBadge
        self.cornerRadius = cornerRadius
        self.onTap = onTap
    }

    // MARK: - Body

    public var body: some View {
        ZStack {
            thumbnailLayer
            if showPlayBadge { playBadge }
            if showDurationBadge, let formatted = durationFormatted {
                durationBadge(formatted)
            }
        }
        .clipShape(RoundedRectangle(cornerRadius: cornerRadius))
        .contentShape(Rectangle())
        .onTapGesture { onTap?() }
        .accessibilityAddTraits(onTap == nil ? [] : .isButton)
        .accessibilityAction { onTap?() }
        .accessibilityLabel(onTap == nil ? "" : String(localized: "media.video.play", bundle: .module))
        .task(id: videoUrlString) { await extractThumbnailIfNeeded() }
    }

    // MARK: - Thumbnail layer (cached image -> extracted frame -> color placeholder)

    @ViewBuilder
    private var thumbnailLayer: some View {
        // Priority 1 : attachment carries a thumbnail URL / thumbHash
        if let att = attachment,
           let thumbUrl = att.thumbnailUrl, !thumbUrl.isEmpty {
            ProgressiveCachedImage(
                thumbHash: att.thumbHash,
                thumbnailUrl: thumbUrl,
                fullUrl: thumbUrl
            ) {
                Color(hex: thumbnailColor).shimmer()
            }
            .aspectRatio(contentMode: .fill)
        }
        // Priority 2 : extracted first-frame
        else if let extracted = thumbnail {
            Image(uiImage: extracted)
                .resizable()
                .aspectRatio(contentMode: .fill)
        }
        // Priority 3 : thumbHash (ou dégradé) pendant l'extraction, repli final
        else {
            pendingPoster
                .overlay {
                    if isLoading {
                        ProgressView()
                            .tint(.white.opacity(0.6))
                    }
                }
        }
    }

    /// Ce qui tient la place d'une première image encore en extraction.
    nonisolated enum PendingLayer: Equatable, Sendable {
        case thumbHash
        case gradient
    }

    /// Le thumbHash décode en moins d'une milliseconde et donne déjà la
    /// silhouette de l'image : tant qu'il existe, c'est lui qui patiente — le
    /// dégradé n'est que le repli d'une pièce qui n'en porte pas (#8231).
    nonisolated static func pendingLayer(thumbHash: String?) -> PendingLayer {
        guard let thumbHash, !thumbHash.isEmpty else { return .gradient }
        return .thumbHash
    }

    @ViewBuilder
    private var pendingPoster: some View {
        if let hash = attachment?.thumbHash, Self.pendingLayer(thumbHash: hash) == .thumbHash {
            ProgressiveCachedImage(thumbHash: hash, thumbnailUrl: nil, fullUrl: nil) {
                placeholder
            }
            .aspectRatio(contentMode: .fill)
        } else {
            placeholder
        }
    }

    private var placeholder: some View {
        Rectangle()
            .fill(
                LinearGradient(
                    colors: [
                        Color(hex: thumbnailColor).opacity(0.25),
                        Color(hex: thumbnailColor).opacity(0.08)
                    ],
                    startPoint: .topLeading,
                    endPoint: .bottomTrailing
                )
            )
            .overlay(
                Image(systemName: "video.fill")
                    .meeshyScaledFont(32)
                    .foregroundStyle(Color.white.opacity(0.2))
            )
    }

    // MARK: - Badges

    private var playBadge: some View {
        ZStack {
            Circle().fill(.ultraThinMaterial).frame(width: MeeshyControlSize.tapTarget, height: MeeshyControlSize.tapTarget)
            Circle().fill(Color(hex: accentColor).opacity(0.85)).frame(width: MeeshyControlSize.regular, height: MeeshyControlSize.regular)
            Image(systemName: "play.fill")
                .font(.system(size: MeeshyIconSize.md, weight: .bold))
                .foregroundStyle(Color.white)
                .offset(x: 1.5)
        }
        .shadow(color: .black.opacity(0.3), radius: 6, y: 3)
    }

    private func durationBadge(_ formatted: String) -> some View {
        // Bottom-LEADING : on garde le coin droit libre pour le footer de
        // la bulle (heure d'envoi + delivery state) qui est posé en
        // .bottomTrailing. Évite le conflit visuel.
        VStack {
            Spacer()
            HStack {
                Text(formatted)
                    .meeshyScaledFont(MeeshyFont.captionSize, weight: .semibold, design: .monospaced)
                    .foregroundStyle(Color.white)
                    .padding(.horizontal, MeeshySpacing.xs)
                    .padding(.vertical, MeeshySpacing.xxs)
                    .background(Capsule().fill(Color.black.opacity(0.6)))
                Spacer()
            }
            .padding(.leading, MeeshySpacing.xs)
            .padding(.bottom, MeeshySpacing.xs)
        }
    }

    // MARK: - Extraction (cached HTTP-range GET + AVAssetImageGenerator)

    private func extractThumbnailIfNeeded() async {
        guard thumbnail == nil, !videoUrlString.isEmpty else { return }
        // If the attachment provides a thumbnail URL, the ProgressiveCachedImage
        // path handles loading. We only run extraction when no URL exists.
        if let att = attachment, let thumbUrl = att.thumbnailUrl, !thumbUrl.isEmpty {
            return
        }
        guard let url = MeeshyConfig.resolveMediaURL(videoUrlString) else { return }

        let resolvedUrl = url.absoluteString
        let thumbKey = "thumb:\(resolvedUrl)"

        // 1. Poster persisté — relu par DISQUE (`cachedFileURL`). `cachedData`
        //    ne voyait que la NSCache mémoire, vide à chaque relance : le
        //    poster était ré-extrait (1 Mo réseau) à chaque ouverture froide.
        //    Décodé borné (`maxPixelSize`) : la clé est partagée avec le poster
        //    plein écran, qui peut y avoir écrit une frame 1080p.
        if let image = await Self.persistedPoster(forKey: thumbKey, using: imageLoader) {
            withAnimation(.easeIn(duration: 0.15)) { self.thumbnail = image }
            return
        }

        let mark = await imageLoader.erasureMark()

        // 2. La vidéo est sur l'appareil : son image s'y lit, sans réseau (#25459).
        if let image = await Self.localFirstFrame(ofVideoAt: resolvedUrl) {
            guard !Task.isCancelled else { return }
            await Self.keep(image, forKey: thumbKey, unlessErasedSince: mark, using: imageLoader)
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.15)) { self.thumbnail = image }
            return
        }

        isLoading = true
        defer { isLoading = false }

        do {
            let image = try await Self.extractRemoteFirstFrame(from: url)
            guard !Task.isCancelled else { return }
            await Self.keep(image, forKey: thumbKey, unlessErasedSince: mark, using: imageLoader)
            guard !Task.isCancelled else { return }
            withAnimation(.easeIn(duration: 0.15)) { self.thumbnail = image }
        } catch {
            // Placeholder remains visible — but the reason is worth a trace: a
            // 401 on protected media and a flaky link are two different bugs.
            Logger.media.debug("Video poster range extraction failed for \(resolvedUrl, privacy: .public): \(error.localizedDescription, privacy: .public)")
        }
    }

    /// Plus grand côté (px) auquel un poster persisté est décodé pour une
    /// surface de liste/bulle — borne la mémoire quand la clé `thumb:<url>`
    /// porte une frame de grade plein écran.
    private static let persistedPosterDecodeSize: CGFloat = 600

    /// La première image de la vidéo déjà rangée dans le cache, `nil` si elle n'y est pas.
    nonisolated static func localFirstFrame(ofVideoAt resolvedUrl: String) async -> UIImage? {
        guard let file = CacheCoordinator.videoLocalFileURL(for: resolvedUrl) else { return nil }
        return await VideoThumbnailGenerator.shared.image(for: .firstFrame(of: file, maxDimension: 600))
    }

    /// Une affiche tirée pendant qu'on effaçait la vidéo ne se garde pas.
    static func keep(_ poster: UIImage, forKey key: String, unlessErasedSince mark: Int, using loader: any MediaImageLoading) async {
        guard let jpegData = poster.jpegData(compressionQuality: 0.7) else { return }
        await loader.store(jpegData, for: key, unlessErasedSince: mark)
    }

    static func persistedPoster(forKey key: String, using loader: any MediaImageLoading) async -> UIImage? {
        guard await loader.persistedFileURL(for: key) != nil else { return nil }
        return await loader.image(for: key, maxPixelSize: persistedPosterDecodeSize)
    }

    // MARK: - Remote first-frame extraction (atom)

    /// Première image d'une vidéo DISTANTE, sans la télécharger : un `GET`
    /// partiel (`Range` sur le premier Mo, où vit la première keyframe) que
    /// `AVAssetImageGenerator` décode en matériel. Atome SDK : aucune
    /// politique réseau, aucune persistance — l'appelant décide QUAND l'appeler
    /// et sous QUELLE clé conserver le résultat (ici `thumb:<url>` ; côté app,
    /// la cascade de poster plein écran, à côté de `VideoAvailabilityResolver`).
    ///
    /// `maxDimension` borne le plus grand côté de la frame rendue ; `timeout`
    /// borne l'attente réseau — une surface qui affiche un fond en attendant
    /// n'a aucune raison de patienter quinze secondes.
    public nonisolated static func extractRemoteFirstFrame(
        from url: URL,
        maxDimension: CGFloat = 300,
        timeout: TimeInterval = 15
    ) async throws -> UIImage {
        var request = URLRequest(url: url)
        request.setValue("bytes=0-1048575", forHTTPHeaderField: "Range")
        request.timeoutInterval = timeout

        let (data, _) = try await URLSession.shared.data(for: request)

        let tempURL = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString)
            .appendingPathExtension("mp4")
        try data.write(to: tempURL)
        defer { try? FileManager.default.removeItem(at: tempURL) }

        guard let image = await VideoThumbnailGenerator.shared.image(for: VideoThumbnailRequest(
            url: tempURL, instants: .start(atMost: 0.1),
            maximumSize: CGSize(width: maxDimension, height: maxDimension), cachesResult: false)) else {
            throw VideoThumbnailError.undecodable
        }
        return image
    }
}

