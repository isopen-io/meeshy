import Foundation
import ImageIO
import UIKit
import UniformTypeIdentifiers
import MeeshySDK

/// **« Mes stickers » rejoint la bibliothèque du serveur** (#23150, décision #23141 § 5).
///
/// L'orchestration produit des primitives du SDK (`StickerSourceKey`, `StickerLibraryUploader`,
/// `StickerLibraryMigration`) : quand ranger, sous quel compte, avec quel texte de remplacement. Quatre règles,
/// toutes FAIL-CLOSED, posées après la revue adversariale du lot :
///   - **rien ne part sans une destination qui l'autorise, interrogée à l'envoi**
///     (`StickerSheetDestination.mayKeepInServerLibrary`) : un sticker posé dans une conversation chiffrée de bout
///     en bout — ou que cet appareil a VUE chiffrée — ne part jamais en clair vers le serveur, et une destination
///     qui ne sait pas dire où elle est n'autorise rien ;
///   - **chaque opération parle au nom du compte capturé à son départ** (`StickerLibraryAccount`) : un changement
///     de compte en vol ne range jamais les stickers de l'un chez l'autre ;
///   - le registre identifiant local → identifiant serveur est PAR COMPTE ;
///   - la bibliothèque d'avant la référence est COMMUNE à l'appareil : elle ne migre qu'avec le consentement
///     explicite de l'utilisateur, sur un appareil à un seul compte, une fois par appareil, et seulement pour les
///     entrées héritées (`migrationAllowed`).
///
/// L'envoi par référence (`UserStickerRef` dans un message `sticker`, #23147) se décide chez
/// `KeyboardStickerDelivery`, avec la référence que `register` rend : ce fichier range, il n'envoie rien.
@MainActor
enum StickerLibrarySync {

    /// Le consentement d'UN compte à ranger côté serveur la bibliothèque locale d'avant la référence. Aucune
    /// interface ne le pose encore (décision produit #23386) : sans lui, la migration ne part pas.
    static func migrationConsentKey(for userID: String) -> String {
        "sticker.library.serverMigration.consented.\(userID)"
    }
    /// Une passe de migration range au plus ce nombre de stickers.
    static let migrationPassLimit = 10

    private static var ledgers: [String: StickerLibraryLedger] = [:]
    private static var migrations: [String: StickerLibraryMigration] = [:]
    private static var migratedThisSession: Set<String> = []

    /// Le texte de remplacement d'un sticker sans description.
    static var fallbackAlt: String {
        String(localized: "sticker.library.alt.fallback", defaultValue: "Sticker", bundle: .main)
    }

    /// Range la source d'un sticker gardé localement et inscrit son identifiant serveur, au nom du compte actif au
    /// moment de l'appel. Sans compte inscrit, rien ne part.
    @discardableResult
    static func register(localID: String, sourceKey: StickerSourceKey, alt: String?, origin: StickerLibraryOrigin,
                         image: @escaping @Sendable () async -> StickerLibraryImage?,
                         uploader: StickerLibraryUploading = StickerLibraryUploader.shared) async -> UserStickerRef? {
        guard let account = await currentAccount(), let ledger = ledger(for: account.userID) else { return nil }
        let described = alt.flatMap(StickerLibraryUploader.servedAlt) ?? fallbackAlt
        guard let ref = try? await uploader.reference(for: sourceKey, alt: described, origin: origin, account: account,
                                                      image: image) else { return nil }
        await ledger.record(localID: localID, serverID: ref.id)
        return ref
    }

    // MARK: - Migration de la bibliothèque d'avant la référence

    /// **Qui peut recevoir la bibliothèque locale d'avant la référence.** Elle est commune à l'appareil et ne dit
    /// pas qui l'a remplie, ni depuis quelle conversation : elle ne part que si l'utilisateur y a consenti, si
    /// l'appareil ne connaît qu'un compte, et si aucun autre compte ne l'a déjà reçue.
    nonisolated static func migrationAllowed(consented: Bool, savedAccountCount: Int, claimedBy: String?, userID: String) -> Bool {
        consented && savedAccountCount <= 1 && (claimedBy == nil || claimedBy == userID)
    }

    /// Les entrées héritées qu'on peut migrer : jamais une entrée `src-`, née avec sa clé de source et rangée par
    /// sa propre voie, ni un sticker REÇU (`received-`), qui a pu être déchiffré d'une conversation chiffrée de bout
    /// en bout et dont le serveur ne doit pas voir le clair.
    nonisolated static func legacyIDs(_ ids: [String]) -> [String] {
        ids.filter { !$0.hasPrefix("src-") && !$0.hasPrefix(StoryStickerLibrary.receivedIDPrefix) }
    }

    /// La provenance d'une entrée héritée, lue à son identifiant.
    nonisolated static func origin(ofLocalID localID: String) -> StickerLibraryOrigin {
        localID.hasPrefix(StoryStickerLibrary.receivedIDPrefix) ? .received : .paste
    }

    /// Lance, sans bloquer, UNE passe de migration par session et par compte, si elle est permise.
    static func migrateLocalLibraryInBackground(localIDs: [String], load: @escaping @Sendable (String) async -> Data?) {
        guard let userID = currentUserID(), !migratedThisSession.contains(userID) else { return }
        let legacy = legacyIDs(localIDs)
        guard !legacy.isEmpty,
              migrationAllowed(consented: UserDefaults.standard.bool(forKey: migrationConsentKey(for: userID)),
                               savedAccountCount: AuthManager.shared.savedAccounts.count,
                               claimedBy: migrationClaim(), userID: userID),
              let ledger = ledger(for: userID) else { return }
        migratedThisSession.insert(userID)
        let migration = migrations[userID] ?? StickerLibraryMigration(uploader: StickerLibraryUploader.shared, ledger: ledger)
        migrations[userID] = migration
        let alt = fallbackAlt
        Task(priority: .utility) {
            guard let account = await currentAccount(), account.userID == userID else { return }
            claimMigration(for: userID)
            _ = await migration.migrate(localIDs: legacy, alt: alt, account: account, limit: migrationPassLimit,
                                        origin: { StickerLibrarySync.origin(ofLocalID: $0) }) { localID in
                await load(localID).map { StickerLibraryImage(bytes: $0, mimeType: StickerLibrarySync.mimeType(of: $0)) }
            }
        }
    }

    // MARK: - « Copier »

    /// Combien de temps une image copiée reste dans le presse-papier.
    static let copyLifetime: TimeInterval = 120

    /// **« Copier »** : les octets gardés deviennent un PNG, ou un GIF s'ils animent, produits À LA VOLÉE et posés
    /// dans le presse-papier de CET appareil seulement, pour deux minutes — jamais écrits sur disque.
    @discardableResult
    static func copy(bytes: Data, pasteboard: UIPasteboard = .general) -> Bool {
        guard let exported = pasteboardRepresentation(of: bytes) else { return false }
        pasteboard.setItems([[exported.type.identifier: exported.data]],
                            options: [.localOnly: true, .expirationDate: Date().addingTimeInterval(copyLifetime)])
        return true
    }

    /// Une animation copiée garde au plus ce nombre d'images : le décodage reste borné en mémoire.
    nonisolated static let maxCopiedFrames = 60

    /// Le PNG (image fixe) ou le GIF (animation) d'octets d'image quelconques ; `nil` s'ils ne se décodent pas.
    nonisolated static func pasteboardRepresentation(of bytes: Data) -> (data: Data, type: UTType)? {
        guard let source = CGImageSourceCreateWithData(bytes as CFData, nil) else { return nil }
        let count = min(CGImageSourceGetCount(source), maxCopiedFrames)
        let frames = (0..<count).compactMap { CGImageSourceCreateImageAtIndex(source, $0, nil) }
        if frames.count > 1, let gif = StickerImageExport.gif(frames, frameDelay: frameDelay(of: source)) {
            return (data: gif, type: UTType.gif)
        }
        guard let first = frames.first, let png = StickerImageExport.png(first) else { return nil }
        return (data: png, type: UTType.png)
    }

    /// Le type d'octets gardés, lu à leur signature : le portail de la passerelle reconvertit, le type ne sert
    /// qu'à nommer la pièce du multipart.
    nonisolated static func mimeType(of bytes: Data) -> String {
        let head = [UInt8](bytes.prefix(12))
        if head.starts(with: [0x47, 0x49, 0x46, 0x38]) { return "image/gif" }
        if head.starts(with: [0x89, 0x50, 0x4E, 0x47]) { return "image/png" }
        if head.count >= 12, Array(head[0...3]) == [0x52, 0x49, 0x46, 0x46], Array(head[8...11]) == [0x57, 0x45, 0x42, 0x50] {
            return "image/webp"
        }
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

    // MARK: - Compte, registre, revendication

    private static func currentUserID() -> String? {
        AuthManager.shared.currentUser?.id
    }

    /// Le compte actif et SON jeton, lus ensemble : si le compte a changé pendant que le jeton se rafraîchissait,
    /// rien n'est rendu.
    private static func currentAccount() async -> StickerLibraryAccount? {
        guard let userID = currentUserID(), let token = await APIClient.shared.freshAuthToken(),
              currentUserID() == userID else { return nil }
        return StickerLibraryAccount(userID: userID, bearerToken: token, serverOrigin: MeeshyConfig.shared.serverOrigin)
    }

    private static var stickersFolder: URL? {
        guard let root = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first else { return nil }
        let folder = root.appendingPathComponent("MeeshyStickers", isDirectory: true)
        try? FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        return folder
    }

    private static var claimURL: URL? {
        stickersFolder?.appendingPathComponent(".server-migration-claim")
    }

    /// Le compte qui a reçu la bibliothèque d'avant la référence, s'il y en a un.
    private static func migrationClaim() -> String? {
        claimURL.flatMap { try? String(contentsOf: $0, encoding: .utf8) }?.trimmingCharacters(in: .whitespacesAndNewlines)
    }

    private static func claimMigration(for userID: String) {
        guard migrationClaim() == nil, let claimURL else { return }
        try? Data(userID.utf8).write(to: claimURL, options: .atomic)
    }

    /// Le registre d'un compte ; un identifiant de compte qui ne serait pas un nom de fichier sûr n'en a pas.
    private static func ledger(for userID: String) -> StickerLibraryLedger? {
        if let known = ledgers[userID] { return known }
        guard StickerLibraryStore.isSafeID(userID), let folder = stickersFolder else { return nil }
        let ledger = StickerLibraryLedger(fileURL: folder.appendingPathComponent(".server-ledger-\(userID).json"))
        ledgers[userID] = ledger
        return ledger
    }
}
