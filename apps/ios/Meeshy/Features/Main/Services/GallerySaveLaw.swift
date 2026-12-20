import Foundation
import MeeshySDK

nonisolated enum GallerySaveIntent: Equatable, Sendable {
    case automatic
    case explicit
    case explicitCopy
}

nonisolated enum GalleryPresence: Equatable, Sendable {
    case absent
    case inPhone
}

nonisolated enum GallerySaveDecision: Equatable, Sendable {
    case write
    case skip
    case signalAlreadyInPhone
    case writeCopy

    var writes: Bool { self == .write || self == .writeCopy }
}

nonisolated enum AlreadyInPhoneAction: String, CaseIterable, Identifiable, Sendable {
    case viewInPhotos
    case saveCopy

    var id: String { rawValue }
}

nonisolated struct GalleryAutoSaveTypes: Equatable, Sendable {
    var photos: Bool
    var videos: Bool

    static let off = GalleryAutoSaveTypes(photos: false, videos: false)
    static let all = GalleryAutoSaveTypes(photos: true, videos: true)

    var savesAny: Bool { photos || videos }
}

nonisolated enum GalleryAutoSaveChoice {
    static let photosKey = "meeshy.media.autoSave.photos.v1"
    static let videosKey = "meeshy.media.autoSave.videos.v1"
}

nonisolated enum GallerySaveLaw {

    static let alreadyInPhoneActions: [AlreadyInPhoneAction] = [.viewInPhotos, .saveCopy]

    static func decide(intent: GallerySaveIntent, presence: GalleryPresence) -> GallerySaveDecision {
        guard presence == .inPhone else { return .write }
        switch intent {
        case .automatic: return .skip
        case .explicit: return .signalAlreadyInPhone
        case .explicitCopy: return .writeCopy
        }
    }

    static func presence(inAlbum: Bool, originAsset: PhotoLibraryAssetPresence?) -> GalleryPresence {
        guard !inAlbum else { return .inPhone }
        switch originAsset {
        case .some(.present), .some(.unknown): return .inPhone
        case .some(.absent), .none: return .absent
        }
    }

    static func copySignature(of source: PhotoLibraryMediaSignature?, nonce: String) -> PhotoLibraryMediaSignature {
        PhotoLibraryMediaSignature(data: Data("meeshy-gallery-copy:\(source?.token ?? ""):\(nonce)".utf8))
    }

    static func autoSaveTypes(master: Bool, photos: Bool?, videos: Bool?) -> GalleryAutoSaveTypes {
        guard master else { return .off }
        return GalleryAutoSaveTypes(photos: photos ?? true, videos: videos ?? true)
    }

    static func autoSaves(isVideo: Bool, types: GalleryAutoSaveTypes) -> Bool {
        isVideo ? types.videos : types.photos
    }

    static func originLinks(serverIdsByLocalId: [String: String],
                            libraryAssetLinks: [String: String]) -> [String: String] {
        serverIdsByLocalId.reduce(into: [:]) { links, pair in
            guard !pair.value.isEmpty, let assetId = libraryAssetLinks[pair.key], !assetId.isEmpty else { return }
            links[pair.value] = assetId
        }
    }

    static func showsInPhoneMark(isRecordedInAlbum: Bool, hasOriginLink: Bool, isHiddenByProtection: Bool) -> Bool {
        !isHiddenByProtection && (isRecordedInAlbum || hasOriginLink)
    }
}
