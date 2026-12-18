import AVFoundation
import UIKit
import UniformTypeIdentifiers

/// **L'affiche d'une vidéo du Kernel** (#23119) : la première image lisible, en JPEG ≤ 256 px, comme la vignette
/// d'une image — scellée ensuite dans le manifeste avec elle. Le clair ne quitte JAMAIS la mémoire : AVFoundation
/// lit la vidéo par un chargeur de ressources qui sert les octets du tableau, aucun fichier n'est écrit.
nonisolated enum KernelVideoPoster {
    static let side: CGFloat = 256

    @concurrent static func make(from data: Data, mimeType: String) async -> Data? {
        guard mimeType.hasPrefix("video/"), !data.isEmpty else { return nil }
        let loader = InMemoryAssetLoader(data: data, mimeType: mimeType)
        guard let url = URL(string: InMemoryAssetLoader.scheme + "://poster/clip") else { return nil }
        let asset = AVURLAsset(url: url)
        asset.resourceLoader.setDelegate(loader, queue: loader.queue)
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: side, height: side)
        generator.requestedTimeToleranceAfter = .positiveInfinity
        let image = try? await generator.image(at: .zero).image
        return withExtendedLifetime(loader) {
            image.flatMap { UIImage(cgImage: $0).jpegData(compressionQuality: 0.7) }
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

/// Sert à AVFoundation les octets d'une vidéo gardée en mémoire, par plages.
private nonisolated final class InMemoryAssetLoader: NSObject, AVAssetResourceLoaderDelegate {
    static let scheme = "meeshy-memory"
    let queue = DispatchQueue(label: "me.meeshy.kernel.poster")
    private let data: Data
    private let contentType: String

    init(data: Data, mimeType: String) {
        self.data = data
        self.contentType = UTType(mimeType: mimeType)?.identifier ?? UTType.mpeg4Movie.identifier
    }

    func resourceLoader(_ resourceLoader: AVAssetResourceLoader,
                        shouldWaitForLoadingOfRequestedResource loadingRequest: AVAssetResourceLoadingRequest) -> Bool {
        if let info = loadingRequest.contentInformationRequest {
            info.contentType = contentType
            info.contentLength = Int64(data.count)
            info.isByteRangeAccessSupported = true
        }
        if let wanted = loadingRequest.dataRequest {
            let start = Int(wanted.currentOffset)
            let length = wanted.requestsAllDataToEndOfResource ? data.count - start : wanted.requestedLength
            let end = min(data.count, start + max(0, length))
            if start < end { wanted.respond(with: data.subdata(in: start..<end)) }
        }
        loadingRequest.finishLoading()
        return true
    }
}
