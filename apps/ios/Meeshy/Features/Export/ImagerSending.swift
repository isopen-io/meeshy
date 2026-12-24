import Foundation
import MeeshySDK

/// **La carte qu'« Envoyer » remet à l'écran d'envoi unique** (#26305) : un média NEUF, fait sur l'appareil. Rien de ce
/// qu'il montre n'y est rattaché (ni message, ni conversation) : seule l'image part, sous le régime de chaque destination.
@MainActor
struct ImagerSending: Identifiable {
    let id: String
    let file: URL
    let model: ShareSheetViewModel

    init(file: URL, output: MessageCardOutput, model: @MainActor (ShareSubject) -> ShareSheetViewModel = { ShareSheetViewModel(subject: $0) }) {
        let media = ShareIncomingMedia(id: UUID().uuidString, mimeType: Self.mimeType(of: output), bytes: Self.size(of: file),
                                       fileURL: file, originalName: file.lastPathComponent)
        self.id = media.id
        self.file = file
        self.model = model(.incoming(ShareIncoming(media: [media], text: nil)))
    }

    /// Partie, ou en chemin, chez au moins un destinataire et sans échec à reprendre.
    var hasLeft: Bool { model.hasSent && model.failedIds.isEmpty }

    /// L'image ne reste pas en clair sur le disque : elle s'efface dès que le dernier envoi en cours l'a lue.
    func discardFile() {
        Task { [model, file] in
            do {
                while model.hasSent, !model.isFinished { try await Task.sleep(for: .seconds(1)) }
            } catch {}
            try? FileManager.default.removeItem(at: file)
        }
    }

    nonisolated static func mimeType(of output: MessageCardOutput) -> String {
        switch output {
        case .image: return "image/png"
        case .gif: return "image/gif"
        case .video: return "video/mp4"
        }
    }

    private nonisolated static func size(of file: URL) -> Int {
        (try? file.resourceValues(forKeys: [.fileSizeKey]).fileSize) ?? 0
    }
}
