import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers
import MeeshySDK

/// **« Mes stickers » rejoint la bibliothèque du serveur** (#23150, décision #23141 § 5).
///
/// L'orchestration produit des primitives du SDK (`StickerSourceKey`, `StickerLibraryUploader`,
/// `StickerLibraryMigration`) : quand ranger, sous quel compte, avec quel texte de remplacement.
///   - un sticker gardé localement est aussi RANGÉ côté serveur, en tâche de fond : résolu, puis téléversé une
///     fois — un Genmoji collé deux fois ne part qu'une fois, une source déjà connue ne coûte aucun octet ;
///   - le registre identifiant local → identifiant serveur est PAR COMPTE : deux comptes sur un appareil ne se
///     prêtent jamais une référence ;
///   - la bibliothèque d'avant la référence migre UNE fois, rejouable sans double effet.
///
/// L'envoi par référence (`UserStickerRef` dans un message `sticker`) revient au lot I-send : ce fichier ne
/// change pas encore ce qui part dans une conversation.
@MainActor
enum StickerLibrarySync {

    private static var ledgers: [String: StickerLibraryLedger] = [:]
    private static var migrations: [String: StickerLibraryMigration] = [:]

    /// Le texte de remplacement d'un sticker sans description (une image collée, un sujet détouré).
    static var fallbackAlt: String {
        String(localized: "sticker.library.alt.fallback", defaultValue: "Sticker", bundle: .main)
    }

    /// Range la source d'un sticker gardé localement et inscrit son identifiant serveur. Sans compte inscrit,
    /// rien ne part : la bibliothèque se rattache à un compte.
    @discardableResult
    static func register(localID: String, sourceKey: StickerSourceKey, alt: String?, origin: StickerLibraryOrigin,
                         image: @escaping @Sendable () async -> StickerLibraryImage?,
                         uploader: StickerLibraryUploading = StickerLibraryUploader.shared) async -> UserStickerRef? {
        guard let ledger = currentLedger() else { return nil }
        let described = alt.flatMap(StickerLibraryUploader.servedAlt) ?? fallbackAlt
        guard let ref = try? await uploader.reference(for: sourceKey, alt: described, origin: origin, image: image) else { return nil }
        await ledger.record(localID: localID, serverID: ref.id)
        return ref
    }

    /// Lance, sans bloquer, la migration de la bibliothèque locale du compte courant.
    static func migrateLocalLibraryInBackground(localIDs: [String], load: @escaping @Sendable (String) async -> Data?) {
        guard let userID = currentUserID(), let ledger = ledger(for: userID) else { return }
        let migration = migrations[userID] ?? StickerLibraryMigration(uploader: StickerLibraryUploader.shared, ledger: ledger)
        migrations[userID] = migration
        let alt = fallbackAlt
        Task(priority: .utility) {
            _ = await migration.migrate(localIDs: localIDs, alt: alt) { localID in
                await load(localID).map { StickerLibraryImage(bytes: $0, mimeType: StickerLibrarySync.mimeType(of: $0)) }
            }
        }
    }

    /// **« Copier »** : les octets gardés deviennent un PNG, ou un GIF s'ils animent, produits À LA VOLÉE et posés
    /// dans le presse-papier — jamais écrits sur disque.
    @discardableResult
    static func copy(bytes: Data, pasteboard: UIPasteboard = .general) -> Bool {
        guard let exported = pasteboardRepresentation(of: bytes) else { return false }
        pasteboard.setData(exported.data, forPasteboardType: exported.type.identifier)
        return true
    }

    /// Le PNG (image fixe) ou le GIF (animation) d'octets d'image quelconques ; `nil` s'ils ne se décodent pas.
    nonisolated static func pasteboardRepresentation(of bytes: Data) -> (data: Data, type: UTType)? {
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil) else { return nil }
        let count = CGImageSourceGetCount(source)
        let frames = (0..<count).compactMap { CGImageSourceCreateImageAtIndex(source, $0, nil) }
        if frames.count > 1, let gif = StickerImageExport.gif(frames, frameDelay: frameDelay(of: source)) {
            return (gif, .gif)
        }
        return frames.first.flatMap(StickerImageExport.png).map { ($0, .png) }
    }

    /// Le type d'octets gardés, lu à leur signature : le portail de la passerelle reconvertit, le type ne sert
    /// qu'à nommer la pièce du multipart.
    nonisolated static func mimeType(of bytes: Data) -> String {
        let head = [UInt8](bytes.prefix(12))
        if head.starts(with: [0x47, 0x49, 0x46, 0x38]) { return "image/gif" }
        if head.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return "image/png" }
        if head.count >= 12, head[0...3] == [0x52, 0x49, 0x46, 0x46], head[8...11] == [0x57, 0x45, 0x42, 0x50] { return "image/webp" }
        if head.starts(with: [0xFF, 0xD8, 0xFF]) { return "image/jpeg" }
        return "application/octet-stream"
    }

    private nonisolated static func frameDelay(of source: CGImageSource) -> Double {
        let properties = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
        let gif = properties?[kCGImagePropertyGIFDictionary] as? [CFString: Any]
        let png = properties?[kCGImagePropertyPNGDictionary] as? [CFString: Any]
        let delay = (gif?[kCGImagePropertyGIFUnclampedDelayTime] ?? gif?[kCGImagePropertyGIFDelayTime]
                     ?? png?[kCGImagePropertyAPNGUnclampedDelayTime] ?? png?[kCGImagePropertyAPNGDelayTime]) as? Double
        return delay ?? 0.1
    }

    private static func currentUserID() -> String? {
        AuthManager.shared.currentUser?.id
    }

    private static func currentLedger() -> StickerLibraryLedger? {
        currentUserID().flatMap(ledger(for:))
    }

    /// Le registre d'un compte, dans le dossier de support de l'app ; un identifiant de compte qui ne serait pas un
    /// nom de fichier sûr n'en a pas.
    private static func ledger(for userID: String) -> StickerLibraryLedger? {
        if let known = ledgers[userID] { return known }
        guard StickerLibraryStore.isSafeID(userID),
              let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        let folder = root.appendingPathComponent("MeeshyStickers", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        let ledger = StickerLibraryLedger(fileURL: folder.appendingPathComponent(".server-ledger-\(userID).json"))
        ledgers[userID] = ledger
        return ledger
    }
}
