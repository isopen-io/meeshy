import Foundation
import MeeshySDK

/// Qui va chercher la page d'un lien pour en faire l'aperçu (#26656).
nonisolated enum LinkPreviewReading: Equatable, Sendable {
    /// Meeshy lit la page et en rend l'image : le site n'apprend rien de cet appareil. Réservé à un contenu que le
    /// serveur lit déjà.
    case throughMeeshy
    /// L'appareil lit lui-même : contenu chiffré de bout en bout, saisie en cours, ou nature inconnue.
    case onDevice

    /// La loi qui gouverne déjà les liens d'une bulle.
    @MainActor static func of(_ message: Message) -> LinkPreviewReading {
        BubbleContent.LinkExposure.isReadOnlyOnDevice(message) ? .onDevice : .throughMeeshy
    }
}

/// L'image servie AVEC un aperçu : des octets, sans adresse à elle. Gardée dans le cache d'images, sous l'adresse
/// Meeshy de l'aperçu, elle suit son budget et sa purge.
nonisolated struct ServedLinkPreviewImages: Sendable {
    let store: DiskCacheStore

    func keep(_ bytes: Data, for page: String) async -> String? {
        guard let address = Self.address(for: page) else { return nil }
        await store.store(bytes, for: address)
        return address
    }

    /// Le cache l'a effacée depuis : aucune adresse ne la rendrait, l'aperçu se redemande.
    func isMissing(from metadata: LinkMetadata) -> Bool {
        guard let address = metadata.imageURL, address.contains(Self.marker) else { return false }
        return store.cachedFileURL(for: address) == nil
    }

    private static let marker = LinkPreviewEndpoint.root.path + "?url="

    static func address(for page: String) -> String? {
        guard var components = URLComponents(string: MeeshyConfig.shared.serverOrigin + LinkPreviewEndpoint.root.path) else { return nil }
        components.queryItems = [URLQueryItem(name: "url", value: page)]
        return components.url?.absoluteString
    }
}

/// Ce que `LinkPreviewStore` interroge pour une adresse qu'il ne connaît pas.
struct LinkPreviewSources {
    var meeshy: LinkPreviewServiceProviding = LinkPreviewService.shared
    /// La lecture directe de la page par l'appareil.
    var page: @MainActor (String) async -> LinkMetadata? = { await LinkPreviewFetcher.shared.metadata(for: $0) }
    var images = ServedLinkPreviewImages(store: CacheCoordinator.shared.images)
    /// La préférence « Aperçu des liens ».
    var allowsReading: @MainActor () -> Bool = { UserPreferencesManager.shared.message.linkPreviewEnabled }
    var now: @MainActor () -> Date = { Date() }
}
