import Foundation
import CryptoKit
import os

/// **Le nom de fichier d'une adresse dans un cache sur disque** (#25229) :
/// l'empreinte de son identité (`MediaCacheIdentity`) et son extension.
enum MediaCacheFileName {

    /// Memoises `address → name`: a SHA-256 hash plus a URL parse on every
    /// call, hit thousands of times during a scroll for the same handful of
    /// avatar/media URLs (device trace 2026-06-10: a notable main-thread cost).
    /// `NSCache` is internally thread-safe.
    private static let known: LockedCache<NSString, NSString> = LockedCache({
        let cache = NSCache<NSString, NSString>()
        cache.countLimit = 4000
        return cache
    }())

    static func current(for address: String) -> String {
        let cacheKey = address as NSString
        if let name = known.object(forKey: cacheKey) { return name as String }
        let name = hashing(MediaCacheIdentity.stableAddress(of: address))
        known.setObject(name as NSString, forKey: cacheKey)
        return name
    }

    /// Le nom sous lequel une adresse signée était rangée avant que l'identité
    /// du fichier ne remplace son adresse. `nil` quand il n'a pas changé.
    static func former(for address: String) -> String? {
        guard MediaCacheIdentity.stableAddress(of: address) != address else { return nil }
        return hashing(address)
    }

    /// Les noms que `address` peut porter sur le disque.
    static func all(for address: String) -> [String] {
        [current(for: address)] + [former(for: address)].compactMap { $0 }
    }

    /// Le chemin de `address` dans `directory`, après y avoir ramené une copie
    /// rangée sous son ancien nom : elle a été téléchargée, elle ne se
    /// retélécharge pas. Le renommage n'a lieu qu'une fois.
    static func entry(for address: String, in directory: URL) -> URL {
        let entry = directory.appendingPathComponent(current(for: address))
        guard let formerName = former(for: address), !FileManager.default.fileExists(atPath: entry.path) else { return entry }
        let former = directory.appendingPathComponent(formerName)
        guard FileManager.default.fileExists(atPath: former.path) else { return entry }
        do {
            try FileManager.default.moveItem(at: former, to: entry)
        } catch {
            Logger.cache.error("Former cache entry could not be renamed: \(error.localizedDescription, privacy: .public)")
        }
        return entry
    }

    private static func hashing(_ address: String) -> String {
        let digest = SHA256.hash(data: Data(address.utf8))
        let hex = digest.prefix(8).map { String(format: "%02x", $0) }.joined()
        let ext = URL(string: address)?.pathExtension ?? ""
        return ext.isEmpty ? hex : "\(hex).\(ext)"
    }
}
