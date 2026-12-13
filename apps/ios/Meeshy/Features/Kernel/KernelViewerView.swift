import AVKit
import MeeshySDK
import MeeshyUI
import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// N10 — visionneuse : image, vidéo, audio, PDF, texte. Rien n'est écrit en
/// clair sur le disque : la vidéo et l'audio sont servis depuis la mémoire
/// par un chargeur de ressources AVFoundation. En mode choisir (#23117), c'est
/// l'aperçu : « Envoyer une copie » ne s'offre qu'une fois l'élément vu, puis
/// l'avertissement S7 de l'hôte décide.
struct KernelViewerView: View {
    @ObservedObject var model: KernelVaultModel
    let entry: KernelEntry
    var onSend: (() -> Void)? = nil
    @State private var data: Data?
    @State private var failed = false
    @State private var attempt = 0
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let data { KernelContentView(data: data, manifest: entry.manifest, onClose: { dismiss() }) }
                else if failed {
                    MeeshyStateBlock(kind: .error, title: String(localized: "kernel.viewer.error", defaultValue: "Impossible d'ouvrir ce fichier"),
                                     primary: MeeshyStateBlockAction(title: String(localized: "kernel.retry", defaultValue: "Réessayer"),
                                                                     systemImage: "arrow.clockwise") { attempt += 1 },
                                     secondary: MeeshyStateBlockAction(title: String(localized: "kernel.close", defaultValue: "Fermer"),
                                                                       systemImage: "xmark") { dismiss() },
                                     art: .none)
                }
                else { ProgressView() }
            }
            .navigationTitle(entry.manifest.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                }
                if let onSend {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(String(localized: "kernel.leave.confirm", defaultValue: "Envoyer une copie"), action: onSend)
                            .disabled(data == nil)
                    }
                }
            }
        }
        .task(id: attempt) { await load() }
        .onDisappear { data = nil }
        .modifier(KernelPrivacyShield())
    }

    /// Le déchiffrement du contenu ; « Réessayer » le rejoue en changeant `attempt`.
    private func load() async {
        failed = false
        do { data = try await model.content(of: entry) } catch {
            guard !Task.isCancelled else { return }
            failed = true
            model.handle(error)
        }
    }
}

private struct KernelContentView: View {
    let data: Data
    let manifest: KernelManifest
    let onClose: () -> Void

    var body: some View {
        let mime = manifest.mimeType
        if mime.hasPrefix("image/"), let image = UIImage(data: data) {
            Image(uiImage: image).resizable().scaledToFit()
        } else if mime == "application/pdf" {
            KernelPDFView(data: data)
        } else if mime.hasPrefix("video/") || mime.hasPrefix("audio/") {
            KernelMemoryPlayer(data: data, mimeType: mime)
        } else if mime.hasPrefix("text/"), let text = String(data: data, encoding: .utf8) {
            ScrollView { Text(text).font(.body.monospaced()).padding() }
        } else {
            MeeshyStateBlock(kind: .empty, title: String(localized: "kernel.viewer.noPreview", defaultValue: "Aperçu indisponible pour ce type de fichier"),
                             primary: MeeshyStateBlockAction(title: String(localized: "kernel.close", defaultValue: "Fermer"),
                                                             systemImage: "xmark", perform: onClose),
                             art: .none)
        }
    }
}

private struct KernelPDFView: UIViewRepresentable {
    let data: Data
    func makeUIView(context: Context) -> PDFView {
        let view = PDFView()
        view.autoScales = true
        view.document = PDFDocument(data: data)
        return view
    }
    func updateUIView(_ uiView: PDFView, context: Context) {}
}

/// Lecture d'un média depuis la mémoire (schéma d'URL privé + chargeur de ressources).
private struct KernelMemoryPlayer: View {
    let data: Data
    let mimeType: String
    @State private var player: AVPlayer?
    @State private var loader: KernelMemoryResourceLoader?

    var body: some View {
        VideoPlayer(player: player)
            .onAppear {
                let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType)
                let asset = AVURLAsset(url: URL(string: "kernel-memory://item")!)
                asset.resourceLoader.setDelegate(loader, queue: .main)
                self.loader = loader
                let item = AVPlayerItem(asset: asset)
                MediaPolicyMonitor.shared.adopt(item, role: .watched)
                player = AVPlayer(playerItem: item)
            }
            .onDisappear {
                player?.pause()
                player = nil
                loader = nil
            }
    }
}

nonisolated final class KernelMemoryResourceLoader: NSObject, AVAssetResourceLoaderDelegate, Sendable {
    private let data: Data
    private let contentType: String

    init(data: Data, mimeType: String) {
        self.data = data
        self.contentType = UTType(mimeType: mimeType)?.identifier ?? UTType.data.identifier
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader, shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        if let info = loadingRequest.contentInformationRequest {
            info.contentType = contentType
            info.contentLength = Int64(data.count)
            info.isByteRangeAccessSupported = true
        }
        if let request = loadingRequest.dataRequest {
            let start = Int(request.requestedOffset)
            let length = request.requestsAllDataToEndOfResource ? data.count - start : request.requestedLength
            let end = min(data.count, start + max(0, length))
            if start < end { request.respond(with: data.subdata(in: start..<end)) }
        }
        loadingRequest.finishLoading()
        return true
    }
}
