import Foundation
import os

/// **L'étagère des téléchargements INTERROMPUS d'un store (#26836).**
///
/// Les octets reçus avant une coupure, un arrêt ou la fermeture de l'app restent
/// ici, sous la clé de leur média, avec le validateur que le serveur leur a donné
/// (`ETag` fort). La reprise ne demande que la suite, et le serveur seul dit si
/// elle va avec ce début (`If-Range`).
///
/// Le dossier est CACHÉ dans celui du store : une partie n'est jamais servie comme
/// un fichier, et elle part avec le cache quand on le vide ou que le compte change.
/// Un début sans note n'est pas reprenable ; il occupe sa place, et part comme les autres.
struct PartialDownloadShelf: Sendable {
    /// Le début d'un fichier, tel qu'il attend sur le disque.
    struct Partial: Equatable {
        let fileURL: URL
        let validator: String
        let bytes: Int64
        let totalBytes: Int64?

        /// D'où demander la suite. Un début déjà entier redemande son dernier
        /// octet : rien n'est rendu sans que le serveur ait confirmé le fichier.
        var resumeOffset: Int64 {
            totalBytes.map { min(bytes, max(0, $0 - 1)) } ?? bytes
        }
    }

    /// Où est le fichier d'un transfert, et s'il survit à une coupure.
    struct Placement: Equatable {
        let fileURL: URL
        let isKept: Bool
    }

    struct Entry: Equatable {
        let fileKey: String
        let bytes: Int
        let modifiedAt: Date
    }

    private struct Note: Codable {
        let validator: String
        let totalBytes: Int64?
    }

    private static let directoryName = ".partials"
    private static let noteExtension = "note"
    private static let logger = MeeshyLog.logger(.diskCache, subsystem: .legacySDK)

    let directory: URL

    init(storeDirectory: URL) {
        directory = storeDirectory.appendingPathComponent(Self.directoryName, isDirectory: true)
    }

    func fileURL(for fileKey: String) -> URL {
        directory.appendingPathComponent(fileKey, isDirectory: false)
    }

    private func noteURL(for fileKey: String) -> URL {
        fileURL(for: fileKey).appendingPathExtension(Self.noteExtension)
    }

    /// Ce qui attend sous `fileKey`, ou `nil` s'il n'y a rien à reprendre.
    func partial(for fileKey: String) -> Partial? {
        guard let bytes = size(of: fileURL(for: fileKey)), bytes > 0,
              let data = try? Data(contentsOf: noteURL(for: fileKey)),
              let note = try? JSONDecoder().decode(Note.self, from: data) else { return nil }
        return Partial(
            fileURL: fileURL(for: fileKey),
            validator: note.validator,
            bytes: bytes,
            totalBytes: note.totalBytes
        )
    }

    /// Range `file`, que la réponse acceptée va remplir : sur l'étagère s'il pourra se
    /// reprendre, hors d'elle sinon. Rien n'est gardé d'un média que le serveur
    /// interdit de stocker (vue unique, éphémère), ni d'une réponse sans validateur.
    ///
    /// La note s'écrit en DERNIER : l'app tuée entre les deux laisse un début sans
    /// note, jamais un début sous le validateur d'une autre version.
    func place(_ file: URL, of fileKey: String, for response: URLResponse, totalBytes: Int64?) -> Placement {
        let shelved = fileURL(for: fileKey)
        guard MediaCacheDirective(response: response).mayPersist,
              let validator = ProgressiveResumeLaw.validator(of: response) else {
            forgetNote(of: fileKey)
            return Placement(fileURL: file == shelved ? takenDown(file) : file, isKept: false)
        }
        var placed = file
        do {
            if file != shelved {
                try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
                remove(fileKey)
                try FileManager.default.moveItem(at: file, to: shelved)
                placed = shelved
            }
            try JSONEncoder().encode(Note(validator: validator, totalBytes: totalBytes))
                .write(to: noteURL(for: fileKey), options: .atomic)
            return Placement(fileURL: placed, isKept: true)
        } catch {
            Self.logger.error("partial download could not be shelved: \(error.localizedDescription, privacy: .public)")
            forgetNote(of: fileKey)
            return Placement(fileURL: placed, isKept: false)
        }
    }

    private func takenDown(_ file: URL) -> URL {
        let destination = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: false)
        do {
            try FileManager.default.moveItem(at: file, to: destination)
            return destination
        } catch {
            return file
        }
    }

    /// Efface ce qui attend sous `fileKey` ; rend les octets libérés.
    @discardableResult
    func remove(_ fileKey: String) -> Int {
        let freed = size(of: fileURL(for: fileKey)) ?? 0
        try? FileManager.default.removeItem(at: fileURL(for: fileKey))
        forgetNote(of: fileKey)
        return Int(freed)
    }

    /// Tout ce qui occupe l'étagère, sans ordre.
    func entries() -> [Entry] {
        let names = (try? FileManager.default.contentsOfDirectory(atPath: directory.path)) ?? []
        return names.compactMap { name in
            guard !name.hasSuffix(".\(Self.noteExtension)"),
                  let attributes = try? FileManager.default.attributesOfItem(atPath: fileURL(for: name).path),
                  let bytes = (attributes[.size] as? NSNumber)?.intValue,
                  let modifiedAt = attributes[.modificationDate] as? Date else { return nil }
            return Entry(fileKey: name, bytes: bytes, modifiedAt: modifiedAt)
        }
    }

    private func forgetNote(of fileKey: String) {
        try? FileManager.default.removeItem(at: noteURL(for: fileKey))
    }

    private func size(of file: URL) -> Int64? {
        ((try? FileManager.default.attributesOfItem(atPath: file.path))?[.size] as? NSNumber)?.int64Value
    }
}
