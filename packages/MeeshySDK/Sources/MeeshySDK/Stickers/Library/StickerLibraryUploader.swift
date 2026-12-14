import Foundation

/// Les octets d'image d'une source, lus SEULEMENT si la bibliothèque ne la connaît pas encore.
public struct StickerLibraryImage: Sendable, Equatable {
    public let bytes: Data
    public let mimeType: String

    public init(bytes: Data, mimeType: String) {
        self.bytes = bytes
        self.mimeType = mimeType
    }
}

public enum StickerLibraryUploadError: Error, Equatable, Sendable {
    /// Le texte de remplacement n'est pas un texte de sticker (vide, ou rien que des blancs).
    case invalidAlt
    /// La source est inconnue et ses octets n'ont pas pu être lus.
    case imageUnavailable
    /// La passerelle a rendu un identifiant qui n'est pas celui d'une `UserStickerRef`.
    case invalidID
}

/// Ce qui transforme une source en référence de bibliothèque.
public protocol StickerLibraryUploading: Sendable {
    func reference(for sourceKey: StickerSourceKey, alt: String, origin: StickerLibraryOrigin, account: StickerLibraryAccount,
                   image: @escaping @Sendable () async -> StickerLibraryImage?) async throws -> UserStickerRef
}

/// **Une source devient une `UserStickerRef` : résolue, puis téléversée UNE fois** (#23150).
///
/// 1. `resolve` demande à la passerelle si CE compte a déjà la source — sans un octet ;
/// 2. seulement si elle est inconnue, `image()` est lue et part en UN téléversement ;
/// 3. l'identifiant opaque rendu devient la référence, avec le texte de remplacement donné.
///
/// Deux collages concurrents d'une même source, par le MÊME compte, partagent la même tâche : ils ne résolvent
/// qu'une fois et ne téléversent qu'une fois. Deux comptes ne partagent jamais une tâche — l'identifiant rendu à
/// l'un ne vaut rien pour l'autre. La résolution est toujours rejouée ensuite — un sticker retiré de la bibliothèque
/// doit être rangé de nouveau, jamais cité sur la foi d'un souvenir local.
public actor StickerLibraryUploader: StickerLibraryUploading {
    public static let shared = StickerLibraryUploader()

    private let api: StickerLibraryAPIProviding
    private struct FlightKey: Hashable {
        let userID: String
        let sourceKey: StickerSourceKey
    }

    private var inFlight: [FlightKey: Task<String, Error>] = [:]
    /// Les appels qui ont REJOINT un vol en cours au lieu d'en ouvrir un : deux collages simultanés d'une même
    /// source n'en font qu'un, et c'est ce compte qui le prouve.
    private(set) var joinedFlights = 0

    public init(api: StickerLibraryAPIProviding = StickerLibraryAPI.shared) {
        self.api = api
    }

    public func reference(for sourceKey: StickerSourceKey, alt: String, origin: StickerLibraryOrigin, account: StickerLibraryAccount,
                          image: @escaping @Sendable () async -> StickerLibraryImage?) async throws -> UserStickerRef {
        guard let servedAlt = Self.servedAlt(alt) else { throw StickerLibraryUploadError.invalidAlt }
        let id = try await serverID(for: sourceKey, origin: origin, account: account, image: image)
        guard let ref = UserStickerRef(id: id, alt: servedAlt) else { throw StickerLibraryUploadError.invalidID }
        return ref
    }

    /// Le texte de remplacement tel qu'une référence le porte : une ligne (les sauts deviennent des espaces),
    /// borné en unités UTF-16 à une frontière de caractère — la borne se compte comme le web la compte —, et
    /// jamais vide.
    public static func servedAlt(_ alt: String) -> String? {
        let oneLine = alt.components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
        var kept = ""
        for character in oneLine {
            guard kept.utf16.count + String(character).utf16.count <= StickerRefLimits.maxAltLength else { break }
            kept.append(character)
        }
        let served = kept.trimmingCharacters(in: .whitespaces)
        return StickerTextLaw.isFilledStickerText(served, maxLength: StickerRefLimits.maxAltLength) ? served : nil
    }

    private func serverID(for sourceKey: StickerSourceKey, origin: StickerLibraryOrigin, account: StickerLibraryAccount,
                          image: @escaping @Sendable () async -> StickerLibraryImage?) async throws -> String {
        let key = FlightKey(userID: account.userID, sourceKey: sourceKey)
        if let running = inFlight[key] {
            joinedFlights += 1
            return try await running.value
        }
        let api = self.api
        let task = Task<String, Error> {
            if let known = try await api.resolve(sourceKey, account: account) { return known }
            guard let read = await image() else { throw StickerLibraryUploadError.imageUnavailable }
            return try await api.upload(StickerLibraryUpload(sourceKey: sourceKey, bytes: read.bytes,
                                                              mimeType: read.mimeType, origin: origin), account: account)
        }
        inFlight[key] = task
        defer { inFlight[key] = nil }
        return try await task.value
    }
}
