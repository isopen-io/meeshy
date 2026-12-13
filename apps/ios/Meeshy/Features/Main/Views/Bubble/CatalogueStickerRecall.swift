import MeeshySDK
import UIKit

/// **Les films de stickers déjà lus, en mémoire BORNÉE** (#23119) : une case qui revient à l'écran rejoue son film
/// tout de suite, au lieu de repasser par l'image de repos puis le disque — c'était le clignotement. Au-delà de la
/// borne, le film le moins récemment vu s'oublie ; le disque (`StickerFilmStore`, plafonné par #23109) le rend.
@MainActor
final class StickerFilmRecall<Value> {
    nonisolated deinit {}
    private let limit: Int
    private var films: [String: Value] = [:]
    private var order: [String] = []

    init(limit: Int) {
        self.limit = max(1, limit)
    }

    nonisolated static func key(templateId: String, languages: [String]) -> String {
        templateId + "|" + languages.joined(separator: ",")
    }

    func film(for key: String) -> Value? {
        guard let film = films[key] else { return nil }
        touch(key)
        return film
    }

    func keep(_ film: Value, for key: String) {
        films[key] = film
        touch(key)
        while order.count > limit { films[order.removeFirst()] = nil }
    }

    private func touch(_ key: String) {
        order.removeAll { $0 == key }
        order.append(key)
    }
}

/// **L'image fixe d'un sticker du catalogue** (#23119), à la place de l'emoji fantôme : rendue une fois depuis son
/// film, gardée en mémoire (bornée) et sur le disque des vignettes — après un redémarrage, la case se dessine avant
/// que son film soit relu.
@MainActor
final class StickerStillShelf {
    nonisolated deinit {}
    static let shared = StickerStillShelf(disk: nil)
    /// La définition d'une image fixe : assez pour la plus grande case, sans peser.
    static let pixelSide = 192

    private let disk: DiskCacheStore?
    private let memory: NSCache<NSString, UIImage> = {
        let cache = NSCache<NSString, UIImage>()
        cache.countLimit = 160
        return cache
    }()

    init(disk: DiskCacheStore?) {
        self.disk = disk
    }

    func still(for key: String) -> UIImage? {
        memory.object(forKey: key as NSString)
    }

    /// L'image fixe relue du disque, quand la mémoire ne l'a pas.
    func restore(_ key: String) async -> UIImage? {
        if let hit = still(for: key) { return hit }
        guard let store = await store(),
              let first = await store.load(for: Self.diskKey(key)).snapshot()?.first,
              let image = UIImage(data: first) else { return nil }
        memory.setObject(image, forKey: key as NSString)
        return image
    }

    func keep(_ image: UIImage, for key: String) async {
        memory.setObject(image, forKey: key as NSString)
        guard let data = image.pngData(), let store = await store() else { return }
        await store.save(data, for: Self.diskKey(key))
    }

    private func store() async -> DiskCacheStore? {
        if let disk { return disk }
        return await CacheCoordinator.shared.thumbnails
    }

    private static func diskKey(_ key: String) -> String {
        "meeshy-sticker-still://" + key + ".png"
    }
}
