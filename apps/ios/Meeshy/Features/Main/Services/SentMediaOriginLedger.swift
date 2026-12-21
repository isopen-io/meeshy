import Combine
import Foundation
import MeeshySDK
import Photos

@MainActor
protocol GalleryOriginLinking: AnyObject {
    func originAssetId(forAttachment attachmentId: String) -> String?
    func link(_ assetIdsByAttachmentId: [String: String])
    func forget(attachmentId: String)
}

protocol GalleryOriginProbing: Sendable {
    func presence(ofAsset localIdentifier: String) -> PhotoLibraryAssetPresence
}

@MainActor
final class SentMediaOriginLedger: GalleryOriginLinking {
    nonisolated deinit {}

    static let shared = SentMediaOriginLedger()
    static let linksKey = "meeshy.media.sentOriginAssets.v1"
    static let orderKey = "meeshy.media.sentOriginAssets.order.v1"
    static let defaultCapacity = 4000

    private let defaults: UserDefaults
    private let capacity: Int
    private var links: [String: String]
    private var order: [String]

    init(defaults: UserDefaults = .standard, capacity: Int = SentMediaOriginLedger.defaultCapacity) {
        self.defaults = defaults
        self.capacity = max(capacity, 1)
        let stored = defaults.dictionary(forKey: Self.linksKey) as? [String: String] ?? [:]
        let storedOrder = (defaults.stringArray(forKey: Self.orderKey) ?? []).filter { stored[$0] != nil }
        self.links = stored
        self.order = storedOrder + stored.keys.filter { !storedOrder.contains($0) }.sorted()
    }

    func originAssetId(forAttachment attachmentId: String) -> String? {
        links[attachmentId]
    }

    func link(_ assetIdsByAttachmentId: [String: String]) {
        let fresh = assetIdsByAttachmentId.filter { !$0.key.isEmpty && !$0.value.isEmpty && links[$0.key] != $0.value }
        guard !fresh.isEmpty else { return }
        for attachmentId in fresh.keys.sorted() {
            if links.updateValue(fresh[attachmentId] ?? "", forKey: attachmentId) == nil {
                order.append(attachmentId)
            }
        }
        if order.count > capacity {
            let overflow = Array(order.prefix(order.count - capacity))
            overflow.forEach { links.removeValue(forKey: $0) }
            order.removeFirst(overflow.count)
        }
        persist()
        fresh.keys.forEach { GalleryInPhoneIndex.noteChange($0) }
    }

    func forget(attachmentId: String) {
        guard links.removeValue(forKey: attachmentId) != nil else { return }
        order.removeAll { $0 == attachmentId }
        persist()
        GalleryInPhoneIndex.noteChange(attachmentId)
    }

    private func persist() {
        defaults.set(links, forKey: Self.linksKey)
        defaults.set(order, forKey: Self.orderKey)
    }
}

struct PhotosOriginAssetProbe: GalleryOriginProbing {
    func presence(ofAsset localIdentifier: String) -> PhotoLibraryAssetPresence {
        guard PHPhotoLibrary.authorizationStatus(for: .readWrite) == .authorized else { return .unknown }
        let found = PHAsset.fetchAssets(withLocalIdentifiers: [localIdentifier], options: nil)
        return found.count > 0 ? .present : .absent
    }
}

@MainActor
enum GalleryInPhoneIndex {
    static let changes = PassthroughSubject<String, Never>()

    static func noteChange(_ attachmentId: String?) {
        guard let attachmentId, !attachmentId.isEmpty else { return }
        changes.send(attachmentId)
    }

    static func isInPhone(attachmentId: String, origins: GalleryOriginLinking? = nil) -> (recorded: Bool, linked: Bool) {
        guard !attachmentId.isEmpty else { return (false, false) }
        let ledger = origins ?? SentMediaOriginLedger.shared
        return (PhotoLibraryManager.shared.isRecordedInAlbum(alias: attachmentId),
                ledger.originAssetId(forAttachment: attachmentId) != nil)
    }
}
