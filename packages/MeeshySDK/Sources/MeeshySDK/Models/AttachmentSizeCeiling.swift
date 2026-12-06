import Foundation

/// Le plafond d'envoi d'un fichier, lu par le client AVANT de le copier (#22103).
///
/// Miroir de `UPLOAD_SIZE_CEILINGS` (`packages/shared/types/upload-limits.ts`,
/// #11266) pour un compte inscrit : Swift ne peut pas importer ce module, et
/// `upload-size-ceiling-swift-parity.test.ts` fige les valeurs des deux côtés.
///
/// La famille se lit comme la passerelle la lit (`getAttachmentType`) : par
/// appartenance aux listes FERMÉES de `ACCEPTED_MIME_TYPES`, jamais par le
/// préfixe. Un TIFF, un PSD ou un MKV n'y sont pas : la passerelle les range
/// dans le document, à son plafond. Le même témoin fige ces listes.
public enum AttachmentSizeCeiling {

    public enum Family: String, CaseIterable, Sendable {
        case image, audio, video, document
    }

    public enum Verdict: Equatable, Sendable {
        case accepted
        case refused(maxMB: Int)
    }

    private static let mebibyte = 1024 * 1024

    static let imageMimeTypes: Set<String> = ["image/jpeg", "image/jpg", "image/png", "image/gif", "image/webp", "image/heic", "image/heif", "image/avif"]
    static let audioMimeTypes: Set<String> = ["audio/mpeg", "audio/mp3", "audio/wav", "audio/ogg", "audio/webm", "audio/mp4", "audio/m4a", "audio/x-m4a", "audio/aac"]
    static let videoMimeTypes: Set<String> = ["video/mp4", "video/webm", "video/ogg", "video/quicktime"]

    public static func ceiling(for family: Family) -> Int {
        switch family {
        case .image: return 100 * mebibyte
        case .audio: return 500 * mebibyte
        case .video: return 4096 * mebibyte
        case .document: return 500 * mebibyte
        }
    }

    public static func family(forMimeType mimeType: String) -> Family {
        let bare = strippingParameters(mimeType)
        if imageMimeTypes.contains(bare) { return .image }
        if audioMimeTypes.contains(bare) { return .audio }
        if videoMimeTypes.contains(bare) { return .video }
        return .document
    }

    public static func verdict(mimeType: String, byteCount: Int) -> Verdict {
        let ceiling = ceiling(for: family(forMimeType: mimeType))
        return byteCount > ceiling ? .refused(maxMB: ceiling / mebibyte) : .accepted
    }

    /// `stripMimeParameters` de la passerelle : `audio/webm;codecs=opus` → `audio/webm`.
    private static func strippingParameters(_ mimeType: String) -> String {
        let head = mimeType.split(separator: ";", maxSplits: 1, omittingEmptySubsequences: false).first.map(String.init) ?? ""
        return (head.isEmpty ? mimeType : head).trimmingCharacters(in: .whitespaces)
    }
}
