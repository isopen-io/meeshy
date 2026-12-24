import Foundation
import MeeshySDK

/// **Le filtre de l'onglet Fichiers** (écran P3) : Récents (tout), puis un type.
nonisolated enum ComposerFilesFilter: String, CaseIterable, Sendable {
    case recents, pdf, sounds, documents, archives

    var label: String {
        switch self {
        case .recents: return String(localized: "composer.files.filter.recents", defaultValue: "Récents", bundle: .main)
        case .pdf: return String(localized: "composer.files.filter.pdf", defaultValue: "PDF", bundle: .main)
        case .sounds: return String(localized: "composer.files.filter.sounds", defaultValue: "Sons", bundle: .main)
        case .documents: return String(localized: "composer.files.filter.documents", defaultValue: "Documents", bundle: .main)
        case .archives: return String(localized: "composer.files.filter.archives", defaultValue: "Archives", bundle: .main)
        }
    }

    func admits(_ file: ShareableFileAttachment) -> Bool {
        switch self {
        case .recents: return true
        case .pdf: return ComposerFilesShelf.isPDF(file)
        case .sounds: return file.kind == .audio
        case .documents: return file.kind == .document && !ComposerFilesShelf.isPDF(file) && !ComposerFilesShelf.isArchive(file)
        case .archives: return ComposerFilesShelf.isArchive(file)
        }
    }

    /// La puce qui ouvre l'app Fichiers, en fin de rangée (« Parcourir… »).
    static let browseChipId = "composer.files.browse"
    static var browseLabel: String {
        String(localized: "composer.files.browse", defaultValue: "Parcourir…", bundle: .main)
    }
    static var rowLabel: String {
        String(localized: "composer.files.filters", defaultValue: "Filtrer les fichiers", bundle: .main)
    }
}

/// Le sens d'un fichier : envoyé par moi, ou reçu de quelqu'un.
nonisolated enum ComposerFileDirection: Equatable, Sendable {
    case sent
    case received(from: String?)
}

/// Un repère de la poignée : un mois, et le premier fichier qui l'ouvre.
nonisolated struct ComposerFilesMark: Equatable, Sendable {
    let id: String
    let label: String
    let year: String
    let fileId: String
}

/// **La loi de l'onglet Fichiers** (#22447) : ce que montre un filtre, la pastille d'un fichier, son sens et la
/// poignée par mois.
nonisolated enum ComposerFilesShelf {
    private static let archiveExtensions: Set<String> = ["zip", "rar", "7z", "gz", "tgz", "tar", "bz2", "xz"]
    private static let archiveMimes: Set<String> = [
        "application/zip", "application/x-zip-compressed", "application/x-7z-compressed", "application/vnd.rar",
        "application/x-rar-compressed", "application/gzip", "application/x-gzip", "application/x-tar", "application/x-bzip2",
    ]

    static func shown(_ files: [ShareableFileAttachment], filter: ComposerFilesFilter) -> [ShareableFileAttachment] {
        files.filter(filter.admits)
    }

    /// Par son nom, ou par qui l'a envoyé.
    static func matching(_ files: [ShareableFileAttachment], words: ComposerContactQuery) -> [ShareableFileAttachment] {
        words.isEmpty ? files : files.filter { words.matches([$0.name, $0.senderName]) }
    }

    static func badge(for file: ShareableFileAttachment) -> String {
        let ext = (file.name as NSString).pathExtension.uppercased()
        guard ext.isEmpty || ext.count > 4 else { return ext }
        return file.kind == .audio
            ? String(localized: "composer.files.badge.sound", defaultValue: "SON", bundle: .main)
            : String(localized: "composer.files.badge.document", defaultValue: "DOC", bundle: .main)
    }

    static func direction(of file: ShareableFileAttachment, me: String?) -> ComposerFileDirection {
        guard let me, !me.isEmpty, file.senderId.caseInsensitiveCompare(me) == .orderedSame else {
            return .received(from: file.senderName.flatMap { $0.isEmpty ? nil : $0 })
        }
        return .sent
    }

    static func marks(for files: [ShareableFileAttachment], calendar: Calendar = .current) -> [ComposerFilesMark] {
        var seen = Set<String>()
        return files.compactMap { file in
            let parts = calendar.dateComponents([.year, .month], from: file.passedAt)
            guard let year = parts.year, let month = parts.month else { return nil }
            let id = String(format: "%04d-%02d", year, month)
            guard seen.insert(id).inserted else { return nil }
            let label = calendar.standaloneMonthSymbols[month - 1].capitalized(with: calendar.locale)
            return ComposerFilesMark(id: id, label: label, year: String(year), fileId: file.attachmentId)
        }
    }

    static func isPDF(_ file: ShareableFileAttachment) -> Bool {
        file.mimeType.lowercased() == "application/pdf" || (file.name as NSString).pathExtension.lowercased() == "pdf"
    }

    static func isArchive(_ file: ShareableFileAttachment) -> Bool {
        archiveMimes.contains(file.mimeType.lowercased())
            || archiveExtensions.contains((file.name as NSString).pathExtension.lowercased())
    }
}
