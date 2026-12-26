import SwiftUI
import AVFoundation
import UIKit
import MeeshySDK
import MeeshyUI

/// Full-screen long-press preview for a STAGED (not-yet-sent) image or video
/// attachment. The composer already holds the media locally
/// (`composerState.pendingMediaFiles`/`pendingThumbnails`), so unlike the
/// recent-media strip's equivalent (`RecentMediaPreview` in
/// `RecentMediaStrip.swift`, which resolves a `PHAsset`), this needs no async
/// PhotoKit round-trip — it renders straight from the local file.
struct AttachmentQuickLookPreview: View {
    enum Kind {
        case image, video

        /// `nil` : la pièce n'a pas d'image à montrer.
        init?(_ type: MessageAttachment.AttachmentType) {
            switch type {
            case .image: self = .image
            case .video: self = .video
            case .audio, .file, .location: return nil
            }
        }

        init?(_ type: ComposerAttachmentType) {
            switch type {
            case .image: self = .image
            case .video: self = .video
            case .voice, .file, .location: return nil
            }
        }
    }

    let kind: Kind
    /// The staged file's local URL. For `.video` this is the actual source to
    /// play; for `.image` it's only used as a higher-quality fallback when no
    /// thumbnail is cached yet.
    let fileURL: URL?
    let thumbnail: UIImage?

    @State private var fullImage: UIImage?
    @State private var player: AVQueuePlayer?
    @State private var looper: AVPlayerLooper?
    @State private var audioTracks = AudioTrackActivator()

    var body: some View {
        ZStack {
            if let image = fullImage ?? thumbnail {
                Image(uiImage: image)
                    .resizable()
                    .scaledToFit()
            } else {
                Color.black.opacity(0.05)
                ProgressView()
            }
            if let player {
                AttachmentQuickLookVideoSurface(player: player)
            }
        }
        .frame(width: 280, height: 280)
        .task {
            switch kind {
            case .image:
                guard fullImage == nil, let fileURL else { return }
                fullImage = await Task.detached(priority: .userInitiated) { () -> UIImage? in
                    guard let data = try? Data(contentsOf: fileURL) else { return nil }
                    return UIImage(data: data)?.preparingThumbnail(of: CGSize(width: 840, height: 840))
                }.value
            case .video:
                guard let fileURL else { return }
                let queue = AVQueuePlayer()
                queue.isMuted = true
                audioTracks.bind(to: queue, effectiveMuted: { true })
                queue.allowsExternalPlayback = false
                queue.preventsDisplaySleepDuringVideoPlayback = false
                let item = AVPlayerItem(url: fileURL)
                looper = AVPlayerLooper(player: queue, templateItem: item)
                MediaPolicyMonitor.shared.adopt(queue, role: .watched)
                player = queue
                queue.play()
            }
        }
        // Tear down the looper BEFORE releasing the player: AVPlayerLooper
        // keeps KVO observers on its player, and releasing both in the wrong
        // order risks a callback landing on an already-deallocating player.
        .onDisappear {
            player?.pause()
            looper = nil
            audioTracks.release()
            player = nil
        }
    }
}

/// Chrome-less `AVPlayerLayer` host — same rationale as
/// `RecentMediaStrip.swift`'s `PreviewVideoSurface`: AVKit's `VideoPlayer`
/// draws unusable transport controls over a black backdrop inside a
/// long-press preview.
private struct AttachmentQuickLookVideoSurface: UIViewRepresentable {
    let player: AVPlayer

    func makeUIView(context: Context) -> PlayerLayerView {
        let view = PlayerLayerView()
        view.playerLayer.videoGravity = .resizeAspect
        view.playerLayer.player = player
        return view
    }

    func updateUIView(_ uiView: PlayerLayerView, context: Context) {
        if uiView.playerLayer.player !== player {
            uiView.playerLayer.player = player
        }
    }

    final class PlayerLayerView: UIView {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
        override class var layerClass: AnyClass { AVPlayerLayer.self }
        var playerLayer: AVPlayerLayer {
            guard let layer = layer as? AVPlayerLayer else {
                preconditionFailure("PlayerLayerView layer must be AVPlayerLayer")
            }
            return layer
        }
    }
}

// MARK: - L'aperçu d'une pièce en attente, quelle que soit sa nature

/// L'appui long d'une pièce en attente : l'image ou la vidéo, sinon la carte qui la nomme. Sans elle, un son ou une
/// archive montrait une carte blanche.
struct PendingAttachmentPreview: View {
    let kind: AttachmentQuickLookPreview.Kind?
    let fileURL: URL?
    let thumbnail: UIImage?
    let facts: AttachmentCardFacts
    let accentColor: String

    var body: some View {
        if let kind {
            AttachmentQuickLookPreview(kind: kind, fileURL: fileURL, thumbnail: thumbnail)
        } else {
            AttachmentCard(facts: facts, accentColor: accentColor)
        }
    }
}

// MARK: - La carte d'une pièce sans image

/// Ce que dit la carte d'une pièce sans image : sa nature, son nom, son format et son poids.
struct AttachmentCardFacts: Equatable {
    let symbol: String
    let title: String
    let detail: String

    init(_ attachment: MessageAttachment) {
        let document = attachment.type == .file && !attachment.isContactCard ? DocumentMediaType.detect(from: attachment) : nil
        let kind = MediaKindLabel.name(MediaKindLabel.kind(for: attachment.type))
        symbol = document?.icon ?? attachment.type.composerGlyph
        title = attachment.type == .audio || attachment.originalName.isEmpty ? kind : attachment.originalName
        detail = Self.line([document?.label, attachment.durationFormatted, attachment.fileSize > 0 ? attachment.fileSizeFormatted : nil])
    }

    init(_ attachment: ComposerAttachment) {
        symbol = attachment.type.glyph
        title = attachment.name
        detail = Self.line([attachment.size.flatMap { $0 > 0 ? MediaFormat.bytes(Int64($0)) : nil }])
    }

    private static func line(_ parts: [String?]) -> String {
        parts.compactMap { $0 }.joined(separator: " · ")
    }
}

struct AttachmentCard: View {
    let facts: AttachmentCardFacts
    let accentColor: String
    @Environment(\.colorScheme) private var colorScheme

    private static let width: CGFloat = 280
    private static let badge: CGFloat = 72
    private var isDark: Bool { colorScheme == .dark }

    var body: some View {
        VStack(spacing: MeeshySpacing.md) {
            Image(systemName: facts.symbol)
                .font(MeeshyFont.relative(MeeshyFont.titleSize, weight: .semibold))
                .foregroundStyle(.white)
                .frame(width: Self.badge, height: Self.badge)
                .background(Color(hex: accentColor), in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
                .accessibilityHidden(true)
            VStack(spacing: MeeshySpacing.xs) {
                Text(facts.title)
                    .font(.headline)
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .lineLimit(3)
                if !facts.detail.isEmpty {
                    Text(facts.detail)
                        .font(.subheadline)
                        .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                }
            }
            .multilineTextAlignment(.center)
        }
        .padding(MeeshySpacing.xl)
        .frame(width: Self.width)
        .background(MeeshyColors.backgroundPrimary(isDark: isDark), in: RoundedRectangle(cornerRadius: MeeshyRadius.lg, style: .continuous))
        .accessibilityElement(children: .combine)
    }
}
