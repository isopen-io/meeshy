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
        var reading = await read(asset, withPoster: withPoster)
        reading.servedBytes = withExtendedLifetime(loader) { loader.servedBytes }
        return reading
    }

    @concurrent static func read(_ asset: AVURLAsset, withPoster: Bool) async -> Reading {
        var reading = Reading()
        if withPoster { reading.poster = await firstImage(of: asset) }
        if let duration = try? await asset.load(.duration) { reading.durationMs = milliseconds(duration) }
        if let size = await shownSize(of: asset) {
            reading.width = size.width
            reading.height = size.height
        }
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

    /// Ce qui manque à ce manifeste, pris du contenu : l'affiche et la durée d'une vidéo, la durée d'un son.
    @concurrent static func missing(of manifest: KernelManifest, in data: Data) async -> Reading? {
        guard manifest.mimeType.hasPrefix("audio/") else {
            return await read(from: data, mimeType: manifest.mimeType, withPoster: manifest.thumbnail == nil)
        }
        return await soundDurationMs(from: data, mimeType: manifest.mimeType).map { Reading(durationMs: $0) }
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

/// **La durée et l'affiche qui manquent à un élément gardé sans elles** (#23136, #23820, #22774), lues quand sa vignette
/// paraît, sans qu'on l'ouvre. En MÉMOIRE seulement : ni la passerelle ni le disque ne les reçoivent, elles s'effacent avec
/// les clés. Une pièce à la fois, et jamais une longue vidéo entière : son en-tête et son index sont à ses bouts.
nonisolated struct KernelShownReading {
    /// Au-delà, la durée attend qu'on ouvre la vidéo.
    static let largest = 512 * 1_048_576
    /// Hors du Wi-Fi, seulement de petites pièces.
    static let sparingLimit = 1_048_576

    private var known: [String: KernelVideoPoster.Reading] = [:]
    /// Déjà lues d'ici, avec ou sans succès : elles ne se retéléchargent pas à chaque passage.
    private(set) var tried: Set<String> = []
    var turn: Task<Void, Never>?

    /// Les parts à lire ; `nil` : rien ne manque, ou cela ne se lit pas d'ici.
    static func parts(of manifest: KernelManifest, sparing: Bool) -> [Int]? {
        guard manifest.lacksItsReading, manifest.plainSize <= (sparing ? sparingLimit : largest) else { return nil }
        let count = KernelCrypto.partCount(plainSize: manifest.plainSize)
        guard count > 2 else { return Array(0..<count) }
        guard manifest.mimeType.hasPrefix("video/") else { return nil }
        let lastPart = manifest.plainSize - (count - 1) * KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        return lastPart < KernelCrypto.segmentSize ? [0, count - 2, count - 1] : [0, count - 1]
    }

    /// Ce contenu, dont seules `parts` ont été lues, dit-il sa vraie durée ? Lu en entier, oui. Troué, seulement si ses boîtes
    /// de premier niveau se suivent jusqu'au bout sans tomber dans un trou, l'index (`moov`) en entier. Un MP4 fragmenté
    /// (`moof`) range sa durée tout au long du fichier : ses bouts annonçaient une seconde pour quarante (#23821).
    static func tellsItsDuration(_ content: Data, parts: [Int]) -> Bool {
        let part = KernelCrypto.segmentsPerPart * KernelCrypto.segmentSize
        let read = Set(parts)
        guard read.count < KernelCrypto.partCount(plainSize: content.count) else { return true }
        func isRead(_ start: Int, _ length: Int) -> Bool {
            length <= content.count - start && (start / part...(start + length - 1) / part).allSatisfy(read.contains)
        }
        var (offset, hasIndex) = (0, false)
        while offset < content.count {
            guard let box = KernelMovieBox(in: content, at: offset, isRead: isRead), box.kind != KernelMovieBox.fragment else { return false }
            if box.kind == KernelMovieBox.index {
                guard isRead(offset, box.size) else { return false }
                hasIndex = true
            }
            offset += box.size
        }
        return hasIndex
    }

    mutating func learn(_ reading: KernelVideoPoster.Reading, of id: String) {
        var merged = known[id] ?? KernelVideoPoster.Reading()
        merged.poster = merged.poster ?? reading.poster
        merged.durationMs = merged.durationMs ?? reading.durationMs
        merged.width = merged.width ?? reading.width
        merged.height = merged.height ?? reading.height
        known[id] = merged
    }

    mutating func note(_ id: String) { tried.insert(id) }

    mutating func forget(_ ids: some Sequence<String>) {
        for id in ids {
            known[id] = nil
            tried.remove(id)
        }
    }

    func completing(_ list: [KernelEntry]) -> [KernelEntry] {
        guard !known.isEmpty else { return list }
        return list.map { entry in
            guard let reading = known[entry.id] else { return entry }
            return KernelEntry(id: entry.id, row: entry.row, manifest: entry.manifest.completed(with: reading))
        }
    }
}

extension KernelVaultModel {
    func readMissing(of entry: KernelEntry, from data: Data, tellsDuration: Bool = true) async {
        guard !entry.isUnderWay else { return }
        await KernelMissingReading(model: self, entry: entry).read(data, tellsDuration: tellsDuration)
    }

    func readShown(_ entry: KernelEntry, sparing: Bool = NetworkConditionMonitor.shared.condition != .wifi) async {
        guard !entry.isUnderWay else { return await KernelAddsUnderWay.shared.complete(entry.id) }
        await KernelMissingReading(model: self, entry: entry).readShown(sparing: sparing)
    }
}

/// L'affiche et la durée qu'un élément n'a pas, lues de son contenu.
@MainActor
struct KernelMissingReading {
    let model: KernelVaultModel
    let entry: KernelEntry

    private var known: KernelManifest { model.entries[entry.row.category]?.first { $0.id == entry.id }?.manifest ?? entry.manifest }

    /// Ce qui manque à cet élément, pris du contenu qu'on vient d'ouvrir. `tellsDuration` faux : sa durée attend l'ouverture.
    func read(_ data: Data, tellsDuration: Bool = true) async {
        let known = known
        guard known.lacksItsReading else { return }
        let startedAt = model.epoch
        guard var reading = await KernelVideoPoster.missing(of: known, in: data) else { return }
        if !tellsDuration { reading.durationMs = nil }
        learn(reading, since: startedAt)
    }

    /// La même chose d'une vidéo lue à mesure : son en-tête et sa première image y suffisent.
    func read(_ content: KernelStreamedContent) async {
        let known = known, startedAt = model.epoch
        guard !entry.isUnderWay else { return }
        let loader = KernelStreamResourceLoader(content: content)
        guard known.lacksItsReading, let asset = loader.asset(scheme: "meeshy-memory") else { return }
        let reading = await KernelVideoPoster.read(asset, withPoster: known.thumbnail == nil)
        withExtendedLifetime(loader) {}
        guard !Task.isCancelled else { return }
        learn(reading, since: startedAt)
    }

    private func learn(_ reading: KernelVideoPoster.Reading, since startedAt: Int) {
        guard reading.poster != nil || reading.durationMs != nil,
              model.epoch == startedAt, let listed = model.entries[entry.row.category], listed.contains(where: { $0.id == entry.id }) else { return }
        if let image = reading.poster.flatMap(UIImage.init(data:)) { model.thumbnails.store(image, for: entry.id) }
        model.shownReading.learn(reading, of: entry.id)
        model.setEntries(listed, for: entry.row.category)
    }

    /// Une vignette paraît : ce qui lui manque se lit à son tour, et s'arrête si elle s'en va. Un échec ne se dit pas, rien
    /// n'a été demandé.
    func readShown(sparing: Bool) async {
        guard !model.shownReading.tried.contains(entry.id), let parts = KernelShownReading.parts(of: entry.manifest, sparing: sparing) else { return }
        let before = model.shownReading.turn
        let turn = Task { [weak model, entry] in
            await before?.value
            guard !Task.isCancelled, let model else { return }
            await KernelMissingReading(model: model, entry: entry).readShown(parts: parts)
        }
        model.shownReading.turn = turn
        await withTaskCancellationHandler { await turn.value } onCancel: { turn.cancel() }
    }

    private func readShown(parts: [Int]) async {
        let startedAt = model.epoch
        guard let listed = model.entries[entry.row.category]?.first(where: { $0.id == entry.id }), listed.manifest.lacksItsReading,
              let token = try? model.session(), let folderKey = try? model.key(for: entry.row.category),
              let dek = try? KernelCrypto.itemKey(of: entry.row, folderKey: folderKey, depositKey: model.deposits.keys[entry.row.category.rawValue]) else { return }
        let transfer = KernelItemTransfer(itemId: entry.id, partCount: entry.row.partCount, dek: dek, service: model.service, session: token,
                                          shelf: await model.shelf())
        guard let data = try? await transfer.read(parts, plainSize: entry.manifest.plainSize), model.epoch == startedAt, !Task.isCancelled else { return }
        await read(data, tellsDuration: KernelShownReading.tellsItsDuration(data, parts: parts))
        guard model.epoch == startedAt else { return }
        model.shownReading.note(entry.id)
    }
}

private extension KernelManifest {
    nonisolated var lacksItsReading: Bool {
        if mimeType.hasPrefix("video/") { return thumbnail == nil || durationMs == nil }
        return mimeType.hasPrefix("audio/") && durationMs == nil
    }

    nonisolated func completed(with reading: KernelVideoPoster.Reading) -> KernelManifest {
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
