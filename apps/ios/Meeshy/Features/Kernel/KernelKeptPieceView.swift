import ImageIO
import MeeshySDK
import MeeshyUI
import SwiftUI

/// Une photo, une vidéo ou un fichier d'un message gardé. Une photo se charge seule derrière son aperçu ; une vidéo ou un
/// fichier attend un toucher.
struct KernelKeptPieceView: View {
    let bytes: @MainActor (@escaping @MainActor (Double) -> Void) async throws -> Data
    let piece: KernelKeptPiece
    /// Inconnue, elle ne s'affiche pas.
    let size: Int?
    let languages: [String]
    var isSticker = false
    @State private var picture: UIImage?
    @State private var data: Data?
    @State private var progress: Double?
    @State private var phase: Phase = .idle
    @State private var isShown = false

    private enum Phase { case idle, loading, ready, failed }

    private var isPhoto: Bool { piece.mimeType.hasPrefix("image/") }
    private var isVideo: Bool { piece.mimeType.hasPrefix("video/") }

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            if isPhoto || isVideo { visual } else { file }
            if let title = piece.title { Text(title).font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold)) }
            if let caption = piece.caption { KernelKeptTextView(text: caption.served(preferredLanguages: languages)) }
        }
        .task { if isPhoto { await load() } }
        .sheet(isPresented: $isShown, onDismiss: { if !isPhoto { release() } }) {
            if let data { KernelKeptPieceSheet(data: data, piece: piece) }
        }
    }

    private var ratio: CGFloat {
        if let picture, picture.size.height > 0 { return picture.size.width / picture.size.height }
        guard let width = piece.width, let height = piece.height, width > 0, height > 0 else { return 1 }
        return CGFloat(width) / CGFloat(height)
    }

    private var visual: some View {
        ZStack {
            if let image = picture ?? piece.preview.flatMap(UIImage.init(data:)) {
                Image(uiImage: image).resizable().scaledToFit()
            } else {
                Color(.secondarySystemBackground)
            }
            if phase == .failed || isVideo {
                MeeshyMediaTransferControl(state: transfer, isPlayable: isVideo,
                                           caption: isVideo ? piece.durationMs.map { MediaFormat.duration(Double($0) / 1000) } : nil,
                                           size: .s48, onDownload: open, onPlay: open, onRetry: open)
            }
        }
        .aspectRatio(ratio, contentMode: .fit)
        .frame(maxWidth: isSticker ? 160 : .infinity, maxHeight: 520)
        .clipShape(MeeshyRadius.card(isSticker ? 0 : MeeshyRadius.lg))
        .contentShape(Rectangle())
        .modifier(OpensCard { open() })
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(piece.alt?.served(preferredLanguages: languages) ?? KernelKeptCopy.kind(isVideo ? "video" : "image"))
        .accessibilityAddTraits(.isButton)
        .accessibilityAction { open() }
    }

    private var transfer: MeeshyMediaTransferState {
        switch phase {
        case .idle, .ready: .ready
        case .loading: .downloading(progress: progress)
        case .failed: .failed
        }
    }

    private var file: some View {
        MeeshyPersonRow(title: piece.chosenName ?? KernelKeptCopy.kind("file"),
                        subtitle: phase == .failed ? KernelViewerCopy.failed : size.flatMap { $0 > 0 ? MediaFormat.bytes(Int64($0)) : nil },
                        showsDivider: false, onPress: open) {
            if phase == .loading {
                MeeshyMediaTransferControl(state: transfer, isPlayable: false, size: .s36)
            } else {
                MeeshyMedallion(systemImage: "doc.fill", shape: .squircle, size: .s44)
            }
        }
    }

    private func open() {
        if data != nil { return isShown = true }
        Task {
            await load()
            isShown = data != nil
        }
    }

    private func release() {
        data = nil
        phase = .idle
    }

    private func load() async {
        guard phase != .loading, data == nil else { return }
        phase = .loading
        progress = nil
        do {
            let read = try await bytes { progress = $0 }
            if isPhoto { picture = await Self.decoded(read) }
            data = read
            phase = .ready
        } catch {
            phase = Task.isCancelled ? .idle : .failed
        }
    }

    /// Décodée hors du fil principal, à la taille de l'écran : une photo de 48 Mpx ne tient pas entière en mémoire.
    @concurrent nonisolated private static func decoded(_ data: Data) async -> UIImage? {
        guard let source = CGImageSourceCreateWithData(data as CFData, [kCGImageSourceShouldCache: false] as CFDictionary),
              let image = ImageDownsampler.thumbnail(source: source, maxPixelSize: 1_600, decodeImmediately: true) else { return nil }
        return UIImage(cgImage: image)
    }
}

/// La pièce en grand, par la visionneuse du Kernel : jamais un fichier en clair sur le disque.
struct KernelKeptPieceSheet: View {
    let data: Data
    let piece: KernelKeptPiece
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            KernelContentView(data: data, manifest: KernelManifest(name: piece.name ?? "", mimeType: piece.mimeType, plainSize: data.count))
                .frame(maxWidth: .infinity, maxHeight: .infinity)
                .navigationTitle(piece.chosenName ?? "")
                .navigationBarTitleDisplayMode(.inline)
                .toolbar {
                    ToolbarItem(placement: .cancellationAction) {
                        Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                    }
                }
        }
        .modifier(KernelPrivacyShield())
    }
}
