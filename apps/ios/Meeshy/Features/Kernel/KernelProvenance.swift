import Foundation
import MeeshySDK

/// De qui vient ce qu'on garde, et de quand (G6, #22950). L'hôte qui montre le média le DÉCLARE, rien ne se devine.
nonisolated struct KernelProvenance: Equatable, Sendable {
    let author: String?
    let date: Date

    /// « de Awa · il y a 2 h » ; sans auteur connu, la date seule.
    func line(now: Date = Date()) -> String {
        let when = RelativeTimeFormatter.string(for: date, style: .long, now: now)
        guard let author, !author.isEmpty else { return when }
        return String(localized: "kernel.keep.from", defaultValue: "de \(author) · \(when)")
    }
}

extension MediaSaveRequest {
    func from(_ author: String?, at date: Date?) -> MediaSaveRequest {
        var request = self
        request.provenance = date.map { KernelProvenance(author: author, date: $0) }
        return request
    }
}

/// Un fichier déjà passé par Meeshy, à garder depuis sa copie locale : son nom, son type, qui l'a envoyé et quand.
nonisolated extension ShareableFileAttachment {
    func kernelFile(at url: URL) -> KernelLocalFile {
        KernelLocalFile(url: url, name: name, mimeType: mimeType, provenance: KernelProvenance(author: senderName, date: passedAt))
    }
}

nonisolated extension ConversationSourceView.Item {
    var provenance: KernelProvenance? {
        ConversationSourceMeta.date(createdAt).map { KernelProvenance(author: senderName, date: $0) }
    }

    func kernelFile(at url: URL) -> KernelLocalFile {
        KernelLocalFile(url: url, name: originalName ?? id, mimeType: mimeType, provenance: provenance)
    }
}
