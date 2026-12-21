import AVFoundation
import Foundation

/// **L'affiche d'une vidéo du Kernel** (#23119) : la première image lisible, en JPEG ≤ 256 px, comme la vignette
/// d'une image — scellée ensuite dans le manifeste avec elle. Le clair ne quitte JAMAIS la mémoire : AVFoundation
/// lit la vidéo par un chargeur qui sert les octets du tableau PAR TRANCHES (#25159) — l'affiche ne lit que
/// l'en-tête et la première image, jamais la vidéo entière.
nonisolated enum KernelVideoPoster {
    static let side: CGFloat = 256

    @concurrent static func make(from data: Data, mimeType: String) async -> Data? {
        await poster(from: data, mimeType: mimeType)?.poster
    }

    /// L'affiche et les octets que le chargeur a dû servir pour la tirer.
    @concurrent static func poster(from data: Data, mimeType: String) async -> (poster: Data, servedBytes: Int)? {
        guard mimeType.hasPrefix("video/"), !data.isEmpty else { return nil }
        let interval = KernelSignpost.begin(.poster)
        defer { KernelSignpost.end(interval) }
        let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType, label: "me.meeshy.kernel.poster")
        guard let asset = loader.asset(scheme: "meeshy-memory") else { return nil }
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: side, height: side)
        generator.requestedTimeToleranceAfter = .positiveInfinity
        do {
            let image = try await generator.image(at: .zero).image
            return withExtendedLifetime(loader) {
                KernelThumbnail.jpeg(image).map { ($0, loader.servedBytes) }
            }
        } catch {
            KernelSignpost.log.info("kernel poster unavailable: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }
}

extension KernelThumbnail {
    /// La vignette d'un élément qui entre au Kernel : celle déjà faite, sinon l'affiche d'une vidéo, sinon celle
    /// d'une image. Hors du fil principal : décoder une photo entière ou une vidéo ne fige pas l'écran.
    @concurrent static func make(from data: Data, mimeType: String, existing: Data?) async -> Data? {
        if let existing { return existing }
        if mimeType.hasPrefix("video/") { return await KernelVideoPoster.make(from: data, mimeType: mimeType) }
        return make(from: data, mimeType: mimeType)
    }
}
