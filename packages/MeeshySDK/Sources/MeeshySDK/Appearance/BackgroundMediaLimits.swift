import Foundation

/// Ce qu'un FICHIER choisi comme fond accepte (#26356) — miroir de
/// `BACKGROUND_MEDIA_LIMITS` et de `refuseBackgroundMedia`
/// (`packages/shared/types/conversation-appearance.ts`). Un GIF ne s'arrête pas
/// et un SVG est un document : ni l'un ni l'autre n'est un fond.
public enum BackgroundMediaLimits {
    private static let mebibyte = 1_024 * 1_024

    public static let imageMaxBytes = 10 * mebibyte
    public static let videoMaxBytes = 25 * mebibyte
    public static let videoMaxDurationMs = 30_000
    public static let imageTypes = ["image/jpeg", "image/png", "image/webp", "image/heic", "image/heif", "image/avif"]
    public static let videoTypes = ["video/mp4", "video/quicktime", "video/webm"]

    /// Un conteneur coupé à trente secondes finit sur l'image suivante.
    private static let videoDurationSlackMs = 500

    public enum Refusal: String, Sendable, Equatable {
        case unsupported
        case imageTooLarge = "image-too-large"
        case videoTooLarge = "video-too-large"
        case videoTooLong = "video-too-long"
    }

    /// `nil` = admis. Une vidéo dont la durée est inconnue est refusée.
    public static func refusal(mimeType: String, bytes: Int, durationMs: Int?) -> Refusal? {
        let type = String(mimeType.prefix { $0 != ";" }).trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard bytes > 0 else { return .unsupported }
        if imageTypes.contains(type) { return bytes > imageMaxBytes ? .imageTooLarge : nil }
        guard videoTypes.contains(type), let durationMs, durationMs > 0 else { return .unsupported }
        if durationMs > videoMaxDurationMs + videoDurationSlackMs { return .videoTooLong }
        return bytes > videoMaxBytes ? .videoTooLarge : nil
    }
}
