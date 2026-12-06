import Foundation

/// Le plafond d'envoi d'un fichier, lu par le client AVANT de le copier (#22103).
///
/// Miroir de `UPLOAD_SIZE_CEILINGS` (`packages/shared/types/upload-limits.ts`,
/// #11266) pour un compte inscrit : Swift ne peut pas importer ce module, et
/// `upload-size-ceiling-swift-parity.test.ts` fige les valeurs des deux côtés.
/// La famille se lit au préfixe du type MIME ; un type inconnu suit le document,
/// comme côté passerelle.
public enum AttachmentSizeCeiling {

    public enum Family: String, CaseIterable, Sendable {
        case image, audio, video, document
    }

    public enum Verdict: Equatable, Sendable {
        case accepted
        case refused(maxMB: Int)
    }

    private static let mebibyte = 1024 * 1024

    public static func ceiling(for family: Family) -> Int {
        switch family {
        case .image: return 100 * mebibyte
        case .audio: return 500 * mebibyte
        case .video: return 4096 * mebibyte
        case .document: return 500 * mebibyte
        }
    }

    public static func family(forMimeType mimeType: String) -> Family {
        let topLevel = mimeType.lowercased().split(separator: "/").first.map(String.init) ?? ""
        return Family(rawValue: topLevel).flatMap { $0 == .document ? nil : $0 } ?? .document
    }

    public static func verdict(mimeType: String, byteCount: Int) -> Verdict {
        let ceiling = ceiling(for: family(forMimeType: mimeType))
        return byteCount > ceiling ? .refused(maxMB: ceiling / mebibyte) : .accepted
    }
}
