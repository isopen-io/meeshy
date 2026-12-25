import AVKit
import MeeshySDK
import MeeshyUI
import PDFKit
import SwiftUI
import UniformTypeIdentifiers

/// N10 — visionneuse : image, vidéo, audio, PDF, texte. Rien n'est écrit en
/// clair sur le disque : la vidéo et l'audio sont servis depuis la mémoire
/// par un chargeur de ressources AVFoundation. En mode choisir (#23117), c'est
/// l'aperçu : « Envoyer » part sans confirmation (#23822) et remet le contenu
/// déjà déchiffré, que l'envoi ne relit pas.
struct KernelViewerView: View {
    @ObservedObject var model: KernelVaultModel
    let entry: KernelEntry
    var onSend: ((Data?) -> Void)? = nil
    @State private var data: Data?
    @State private var failed = false
    @State private var attempt = 0
    @State private var progress: Double?
    @State private var exporting: KernelExport?
    @State private var confirmsDelete = false
    @State private var refusal: String?
    @Environment(\.dismiss) private var dismiss

    var body: some View {
        NavigationStack {
            Group {
                if let data { KernelContentView(data: data, manifest: entry.manifest) }
                else { transfer }
            }
            .modifier(KernelDepositMention(isDeposit: entry.row.isDeposit))
            .navigationTitle(entry.manifest.name)
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button(String(localized: "kernel.close", defaultValue: "Fermer")) { dismiss() }
                }
                if let onSend {
                    ToolbarItem(placement: .confirmationAction) {
                        Button(KernelHomeCopy.send) { onSend(data) }
                    }
                } else {
                    ToolbarItemGroup(placement: .bottomBar) { actions }
                }
            }
        }
        .modifier(KernelExportFlow(asked: $exporting))
        .alert(KernelHomeCopy.deleteQuestion(1), isPresented: $confirmsDelete) {
            Button(KernelHomeCopy.delete, role: .destructive) { Task { await delete() } }
            Button(KernelHomeCopy.cancel, role: .cancel) {}
        }
        .alert(refusal ?? "", isPresented: Binding(get: { refusal != nil }, set: { if !$0 { refusal = nil } })) {
            Button(String(localized: "kernel.close", defaultValue: "Fermer"), role: .cancel) {}
        }
        .task(id: attempt) { await load() }
        .onDisappear { data = nil }
        .modifier(KernelPrivacyShield())
    }

    /// Gérer (#22775) : exporter une copie, ou supprimer pour de bon. En mode choisir, « Envoyer » est la seule action.
    @ViewBuilder private var actions: some View {
        Button(KernelExportCopy.export, systemImage: "square.and.arrow.up") { exporting = KernelExport([entry], from: model, data: data) }
        Spacer()
        Button(KernelHomeCopy.delete, systemImage: "trash", role: .destructive) { confirmsDelete = true }
            .tint(MeeshyColors.error)
    }

    /// Supprimé, la visionneuse se ferme ; refusé, elle reste et dit pourquoi.
    private func delete() async {
        guard await model.deletes(entry) else { return refusal = model.lastError }
        dismiss()
    }

    /// La lecture se lit sur UN contrôle du kit (règle 9) : l'anneau qui avance, puis ↻ qui la rejoue, la taille
    /// scellée au manifeste en légende. Un seul visage monté ; l'échec garde sa phrase sous lui.
    private var transfer: some View {
        VStack(spacing: MeeshySpacing.md) {
            MeeshyMediaTransferControl(state: failed ? .failed : .downloading(progress: progress), isPlayable: false,
                                       caption: MediaFormat.bytes(Int64(entry.manifest.plainSize)), size: .s48,
                                       onRetry: { attempt += 1 })
                .accessibilityIdentifier("kernel.viewer.transfer")
            if failed {
                Text(KernelViewerCopy.failed)
                    .font(.footnote)
                    .foregroundStyle(.secondary)
                    .multilineTextAlignment(.center)
                    .transition(.opacity)
            }
        }
        .padding(MeeshySpacing.xl)
    }

    /// Le déchiffrement du contenu ; ↻ le rejoue en changeant `attempt`.
    private func load() async {
        failed = false
        progress = nil
        do {
            let content = try await model.content(of: entry) { progress = $0 }
            data = content
            await model.drawMissingPoster(of: entry, from: content)
            await model.readMissingDuration(of: entry, from: content)
        } catch {
            guard !Task.isCancelled else { return }
            failed = true
            UIAccessibility.post(notification: .announcement, argument: KernelViewerCopy.failed)
            model.handle(error)
        }
    }
}

enum KernelViewerCopy {
    static var failed: String {
        String(localized: "kernel.viewer.error", defaultValue: "Impossible d'ouvrir ce fichier")
    }
}

struct KernelContentView: View {
    let data: Data
    let manifest: KernelManifest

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
                             art: .none, size: .compact)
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
                guard let asset = loader.asset(scheme: "kernel-memory") else { return }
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

