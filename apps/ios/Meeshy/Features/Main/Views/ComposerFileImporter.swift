import Foundation
import os
import MeeshySDK

// MARK: - L'import de documents dans le tiroir du composer
//
// Extrait de `ConversationView+AttachmentHandlers.swift` (cohésion) : la copie
// d'un fichier choisi dans le sélecteur de documents vers notre conteneur ne
// lit aucun état de la conversation. La conversation reste propriétaire de
// `pendingAttachments` : elle reçoit le rapport et ajoute les copies.

/// Une pièce importée dont la copie temporaire existe DÉJÀ dans notre conteneur.
nonisolated struct ImportedFileCopy: Sendable {
    let tempURL: URL
    let fileName: String
    let mimeType: String
    let fileSize: Int
    /// Sortie du Kernel (#22449) : sa copie ne rejoint jamais le brouillon durable.
    var isKernelExit = false
    /// La clé du média Meeshy dont vient le fichier (#22448) : la zone la numérote dans l'onglet Meeshy.
    var sourceKey: String? = nil
    /// La vignette d'une pièce du Kernel (#23823), déchiffrée en mémoire : la zone montre l'image dès l'arrivée.
    var thumbnail: Data? = nil
}

/// Ce qui a empêché un fichier de rejoindre la zone d'attachement (#22103).
/// `unreadable(fileName: nil)` : le sélecteur lui-même n'a rien pu remettre.
nonisolated enum FileImportIssue: Equatable, Sendable {
    case tooLarge(fileName: String, maxMB: Int)
    case unreadable(fileName: String?)
}

nonisolated struct FileImportReport: Sendable {
    let copies: [ImportedFileCopy]
    let issues: [FileImportIssue]
}

/// Un import demandé par une porte (sélecteur, Sources, feuille de l'invité),
/// mis en file par la conversation : sa copie vit et meurt avec l'écran.
nonisolated struct FileImportRequest: Identifiable, Sendable {
    let id = UUID()
    let urls: [URL]
    /// Les éléments sortis du Kernel, en mémoire jusqu'à leur seule copie (#22449).
    var kernelExits: [KernelPickedItem] = []
    /// Les tuiles posées au choix de ces fichiers (#26812).
    var tileIds: [String] = []

    var kernelArrivalIds: [String] { kernelExits.compactMap(\.arrivalId) }
    /// Les tuiles de la zone qui attendent ces pièces : la copie admise les remplace.
    var awaitedTileIds: [String] { tileIds + kernelArrivalIds }
}

nonisolated enum ComposerFileImporter {

    /// Le même rapport que `importFiles`, la lecture et la copie faites HORS du
    /// fil principal (`@concurrent`) : un fichier lourd ne gèle plus l'app
    /// pendant sa copie, et l'appelant reprend sur son acteur pour l'ajout.
    @concurrent
    static func importFilesInBackground(
        _ urls: [URL],
        using importer: @Sendable ([URL]) -> FileImportReport = { importFiles($0) }
    ) async -> FileImportReport {
        importer(urls)
    }

    /// Ce que la conversation reçoit d'un import terminé : rien si elle est
    /// partie pendant la copie (`isCancelled`), et alors ses copies sont
    /// retirées du dossier temporaire — une vidéo de plusieurs Go n'y reste pas.
    static func settle(_ report: FileImportReport, isCancelled: Bool) -> FileImportReport? {
        guard isCancelled else { return report }
        report.copies.forEach { try? FileManager.default.removeItem(at: $0.tempURL) }
        return nil
    }

    /// Mesure chaque fichier AVANT de le copier : au-delà de son plafond
    /// (`AttachmentSizeCeiling`), il est refusé par son nom et n'est pas copié.
    /// La portée de sécurité n'est ouverte que si l'URL en porte une : un fichier
    /// de la feuille Sources vit dans notre bac à sable et n'en a pas (#22102) ;
    /// sa source temporaire est retirée une fois traitée.
    static func importFiles(_ urls: [URL]) -> FileImportReport {
        let outcomes = urls.map(importFile)
        return FileImportReport(
            copies: outcomes.compactMap { if case .success(let copy) = $0 { copy } else { nil } },
            issues: outcomes.compactMap { if case .failure(let issue) = $0 { issue.value } else { nil } }
        )
    }

    /// Une requête entière, hors du fil principal : fichiers puis sorties du Kernel.
    @concurrent
    static func importInBackground(_ request: FileImportRequest) async -> FileImportReport {
        let files = importFiles(request.urls)
        let exits = importKernelExits(request.kernelExits)
        return FileImportReport(copies: files.copies + exits.copies, issues: files.issues + exits.issues)
    }

    /// Un élément sorti du Kernel est écrit UNE fois, là où vit
    /// la pièce jointe qui part, protégé tant que l'appareil est verrouillé —
    /// jamais dans un dossier intermédiaire, et jamais au-delà de ce lancement.
    static func importKernelExits(_ items: [KernelPickedItem],
                                  byteCount: (KernelPickedItem) -> Int = { $0.data.count }) -> FileImportReport {
        let outcomes = items.map { item -> Result<ImportedFileCopy, Refusal> in
            let size = byteCount(item)
            if case .refused(let maxMB) = AttachmentSizeCeiling.verdict(mimeType: item.mimeType, byteCount: size) {
                return .failure(Refusal(value: .tooLarge(fileName: item.name, maxMB: maxMB)))
            }
            let name = ImportedCopyName.copyName(of: item.name, through: .conversationFile)
            let tempURL: URL
            do {
                tempURL = try KernelExitFile.home().appendingPathComponent(name)
                try item.data.write(to: tempURL, options: [.atomic, .completeFileProtection])
            } catch {
                return .failure(Refusal(value: .unreadable(fileName: item.name)))
            }
            return .success(ImportedFileCopy(tempURL: tempURL, fileName: item.name, mimeType: item.mimeType, fileSize: size, isKernelExit: true,
                                              thumbnail: item.thumbnail))
        }
        return FileImportReport(
            copies: outcomes.compactMap { if case .success(let copy) = $0 { copy } else { nil } },
            issues: outcomes.compactMap { if case .failure(let issue) = $0 { issue.value } else { nil } }
        )
    }

    private struct Refusal: Error { let value: FileImportIssue }

    private static func importFile(_ url: URL) -> Result<ImportedFileCopy, Refusal> {
        let scoped = url.startAccessingSecurityScopedResource()
        defer { if scoped { url.stopAccessingSecurityScopedResource() } }
        defer { SourceFiles.discard(url) }

        let fileName = url.lastPathComponent
        guard let size = measuredSize(of: url) else {
            return .failure(Refusal(value: .unreadable(fileName: fileName)))
        }
        let mimeType = MimeTypeResolver.mimeType(forURL: url)
        if case .refused(let maxMB) = AttachmentSizeCeiling.verdict(mimeType: mimeType, byteCount: size) {
            return .failure(Refusal(value: .tooLarge(fileName: fileName, maxMB: maxMB)))
        }

        let tempURL = FileManager.default.temporaryDirectory.appendingPathComponent(ImportedCopyName.copyName(of: fileName, through: .conversationFile))
        do {
            try FileManager.default.copyItem(at: url, to: tempURL)
        } catch {
            Logger.messages.error("File import copy failed for \(fileName, privacy: .public): \(error.localizedDescription, privacy: .public)")
            return .failure(Refusal(value: .unreadable(fileName: fileName)))
        }
        return .success(ImportedFileCopy(tempURL: tempURL, fileName: fileName, mimeType: mimeType, fileSize: size,
                                         sourceKey: SourceFiles.sourceKey(of: url)))
    }

    private static func measuredSize(of url: URL) -> Int? {
        (try? FileManager.default.attributesOfItem(atPath: url.path))?[.size] as? Int
    }

    static func fileSize(of url: URL) -> Int {
        measuredSize(of: url) ?? 0
    }
}

// MARK: - Ce que l'alerte dit d'un refus (catalogue, 7 langues)

nonisolated extension FileImportIssue {
    var title: String { title(bundle: .main) }
    var message: String { message(bundle: .main, locale: .current) }

    func title(bundle: Bundle) -> String {
        switch self {
        case .tooLarge:
            String(localized: "attachment.import.too_large.title", defaultValue: "Fichier trop lourd", bundle: bundle)
        case .unreadable:
            String(localized: "attachment.import.unreadable.title", defaultValue: "Import impossible", bundle: bundle)
        }
    }

    func message(bundle: Bundle, locale: Locale) -> String {
        switch self {
        case .tooLarge(let fileName, let maxMB):
            String(format: String(localized: "attachment.import.too_large.message", defaultValue: "« %1$@ » dépasse %2$@ Mo, la taille maximale pour ce type de fichier.", bundle: bundle), fileName, maxMB.formatted(.number.locale(locale)))
        case .unreadable(let fileName?):
            String(format: String(localized: "attachment.import.unreadable.message", defaultValue: "« %@ » n'a pas pu être lu.", bundle: bundle), fileName)
        case .unreadable(nil):
            String(localized: "attachment.import.picker_failed.message", defaultValue: "Le fichier choisi n'a pas pu être ouvert.", bundle: bundle)
        }
    }

    static var chooseAnotherFile: String {
        String(localized: "attachment.import.choose_another", defaultValue: "Choisir un autre fichier", bundle: .main)
    }
}
