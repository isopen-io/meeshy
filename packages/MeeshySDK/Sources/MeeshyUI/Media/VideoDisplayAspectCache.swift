import Foundation
import MeeshySDK
import os

/// In-memory cache des aspect ratios d'affichage (post-rotation `preferredTransform`)
/// par FICHIER vidéo (`MediaCacheIdentity`) : clé, adresse résolue et adresse signée se valent. Évite de re-résoudre l'`AVAsset` à chaque apparition
/// de bulle.
///
/// Vie : session (vidé au cold start). Borné à `capacity` entrées, les plus anciennes partent d'abord : une
/// session longue (iPad laissé ouvert, fil de réels) ne garde plus chaque vidéo jamais vue.
///
/// Utilisé par `_InlineRenderer.bubbleAspectRatio` pour servir une valeur juste
/// dès la 2e apparition d'une vidéo donnée dans la session.
public actor VideoDisplayAspectCache {
    public static let shared = VideoDisplayAspectCache()

    static let capacity = 2_000
    private var cache = BoundedFIFOMap<String, CGFloat>(capacity: VideoDisplayAspectCache.capacity)

    public init() {}

    public func ratio(for url: String) -> CGFloat? {
        cache[MediaCacheIdentity.resolvedStableAddress(of: url)]
    }

    public func store(_ ratio: CGFloat, for url: String) {
        cache[MediaCacheIdentity.resolvedStableAddress(of: url)] = ratio
        Self.memorize(ratio, for: url)
    }

    // MARK: - Lecture SYNCHRONE (#25459)

    /// Le même savoir, lisible SANS attendre l'acteur : une bulle qui se monte
    /// lit son ratio mesuré à sa construction, et se pose dans sa forme finale
    /// dès la première image au lieu de rendre un ratio provisoire puis de
    /// changer de hauteur une fois l'`await` revenu.
    private nonisolated static let memo = OSAllocatedUnfairLock(
        initialState: BoundedFIFOMap<String, CGFloat>(capacity: VideoDisplayAspectCache.capacity))

    public nonisolated static func memorized(for url: String) -> CGFloat? {
        let key = MediaCacheIdentity.resolvedStableAddress(of: url)
        return memo.withLock { $0[key] }
    }

    public nonisolated static func memorize(_ ratio: CGFloat, for url: String) {
        guard ratio.isFinite, ratio > 0, !url.isEmpty else { return }
        let key = MediaCacheIdentity.resolvedStableAddress(of: url)
        memo.withLock { $0[key] = ratio }
    }
}
