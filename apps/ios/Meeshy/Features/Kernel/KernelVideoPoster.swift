import AVFoundation
import Foundation
import MeeshySDK
import UIKit

/// **L'affiche d'une vidéo du Kernel** (#23119) : la première image lisible, en JPEG ≤ 256 px, comme la vignette
/// d'une image — scellée ensuite dans le manifeste avec elle. Le clair ne quitte JAMAIS la mémoire : AVFoundation
/// lit la vidéo par un chargeur qui sert les octets du tableau PAR TRANCHES (#25159) — l'affiche ne lit que
/// l'en-tête et la première image, jamais la vidéo entière.
nonisolated enum KernelVideoPoster {
    static let side: CGFloat = 256

    @concurrent static func make(from data: Data, mimeType: String) async -> Data? {
        await poster(from: data, mimeType: mimeType)?.poster
    }

    /// Ce qu'une vidéo dit d'elle à son entrée : son affiche, sa durée, et ses dimensions telles qu'on la voit (#23820).
    struct Reading: Sendable {
        var poster: Data?
        var width: Int?
        var height: Int?
        var durationMs: Int?
        /// Les octets que le chargeur a dû servir pour tout lire.
        var servedBytes = 0
    }

    /// L'affiche et les octets que le chargeur a dû servir pour la tirer.
    @concurrent static func poster(from data: Data, mimeType: String) async -> (poster: Data, servedBytes: Int)? {
        guard let reading = await read(from: data, mimeType: mimeType), let poster = reading.poster else { return nil }
        return (poster, reading.servedBytes)
    }

    /// `nil` : ce n'est pas une vidéo. Ce qui ne se lit pas reste vide, sans emporter le reste.
    @concurrent static func read(from data: Data, mimeType: String, withPoster: Bool = true) async -> Reading? {
        guard mimeType.hasPrefix("video/"), !data.isEmpty else { return nil }
        let interval = KernelSignpost.begin(.poster)
        defer { KernelSignpost.end(interval) }
        let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType, label: "me.meeshy.kernel.poster")
        guard let asset = loader.asset(scheme: "meeshy-memory") else { return Reading() }
        var reading = Reading()
        if withPoster { reading.poster = await firstImage(of: asset) }
        if let duration = try? await asset.load(.duration) { reading.durationMs = milliseconds(duration) }
        if let size = await shownSize(of: asset) {
            reading.width = size.width
            reading.height = size.height
        }
        reading.servedBytes = withExtendedLifetime(loader) { loader.servedBytes }
        return reading
    }

    /// La durée d'un son (#22774), lue en mémoire comme celle d'une vidéo. `nil` : ce n'est pas un son, ou il ne se lit pas.
    @concurrent static func soundDurationMs(from data: Data, mimeType: String) async -> Int? {
        guard mimeType.hasPrefix("audio/"), !data.isEmpty else { return nil }
        let loader = KernelMemoryResourceLoader(data: data, mimeType: mimeType, label: "me.meeshy.kernel.sound")
        guard let asset = loader.asset(scheme: "meeshy-memory") else { return nil }
        let duration = try? await asset.load(.duration)
        return withExtendedLifetime(loader) { duration.flatMap(milliseconds) }
    }

    private static func firstImage(of asset: AVURLAsset) async -> Data? {
        let generator = AVAssetImageGenerator(asset: asset)
        generator.appliesPreferredTrackTransform = true
        generator.maximumSize = CGSize(width: side, height: side)
        generator.requestedTimeToleranceAfter = .positiveInfinity
        do {
            return KernelThumbnail.jpeg(try await generator.image(at: .zero).image)
        } catch {
            KernelSignpost.log.info("kernel poster unavailable: \(error.localizedDescription, privacy: .public)")
            return nil
        }
    }

    /// Une vidéo filmée debout est rangée couchée, avec une rotation : ce qu'on garde est ce qu'on voit.
    private static func shownSize(of asset: AVURLAsset) async -> (width: Int, height: Int)? {
        guard let track = try? await asset.loadTracks(withMediaType: .video).first,
              let (size, transform) = try? await track.load(.naturalSize, .preferredTransform) else { return nil }
        let shown = CGRect(origin: .zero, size: size).applying(transform)
        guard shown.width >= 1, shown.height >= 1 else { return nil }
        return (Int(shown.width.rounded()), Int(shown.height.rounded()))
    }

    static func milliseconds(_ duration: CMTime) -> Int? {
        let seconds = duration.seconds
        guard seconds.isFinite, seconds > 0 else { return nil }
        return Int((seconds * 1000).rounded())
    }
}

extension KernelVaultModel {
    /// L'affiche (#23136) ou la durée (#23820) qui manque à une vidéo gardée avant qu'on sache les lire : prises du contenu
    /// qu'on vient d'ouvrir. En mémoire seulement : ni la passerelle ni le disque ne les reçoivent, elles s'effacent avec les clés.
    func drawMissingPoster(of entry: KernelEntry, from data: Data) async {
        let known = entry.manifest
        guard known.thumbnail == nil || known.durationMs == nil else { return }
        let startedAt = epoch
        guard let reading = await KernelVideoPoster.read(from: data, mimeType: known.mimeType, withPoster: known.thumbnail == nil),
              reading.poster != nil || reading.durationMs != nil,
              epoch == startedAt, let listed = entries[entry.row.category], listed.contains(where: { $0.id == entry.id }) else { return }
        if let image = reading.poster.flatMap(UIImage.init(data:)) { thumbnails.store(image, for: entry.id) }
        let drawn = KernelEntry(id: entry.id, row: entry.row, manifest: known.drawn(with: reading))
        setEntries(listed.map { $0.id == entry.id ? drawn : $0 }, for: entry.row.category)
    }

    /// La durée d'un son gardé avant qu'on sache la lire (#22774) : même règle, en mémoire seulement.
    func readMissingDuration(of entry: KernelEntry, from data: Data) async {
        guard entry.manifest.durationMs == nil else { return }
        let startedAt = epoch
        guard let duration = await KernelVideoPoster.soundDurationMs(from: data, mimeType: entry.manifest.mimeType),
              epoch == startedAt, let listed = entries[entry.row.category], listed.contains(where: { $0.id == entry.id }) else { return }
        let timed = KernelEntry(id: entry.id, row: entry.row, manifest: entry.manifest.lasting(duration))
        setEntries(listed.map { $0.id == entry.id ? timed : $0 }, for: entry.row.category)
    }
}

private extension KernelManifest {
    func lasting(_ milliseconds: Int) -> KernelManifest {
        KernelManifest(name: name, mimeType: mimeType, plainSize: plainSize, width: width, height: height, durationMs: milliseconds,
                       thumbnail: thumbnail, addedAt: addedAt, source: source)
    }

    func drawn(with reading: KernelVideoPoster.Reading) -> KernelManifest {
        KernelManifest(name: name, mimeType: mimeType, plainSize: plainSize, width: width ?? reading.width, height: height ?? reading.height,
                       durationMs: durationMs ?? reading.durationMs, thumbnail: thumbnail ?? reading.poster, addedAt: addedAt, source: source)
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
