import UserNotifications
import Foundation

extension NotificationService {

    // MARK: - Attachments

    /// Taille d'un fichier local, `nil` s'il a disparu. C'est la mesure du
    /// SECOND étage de `NSEAttachmentPolicy` : un serveur n'est jamais tenu par
    /// la taille qu'il annonce sur le fil.
    static func fileSize(at url: URL) -> Int? {
        guard let attributes = try? FileManager.default.attributesOfItem(atPath: url.path) else {
            return nil
        }
        return (attributes[.size] as? NSNumber)?.intValue
    }

    /// Creates a UNNotificationAttachment from raw bytes for a message media.
    /// Picks the right file extension + UTI typeHint so iOS renders the attachment
    /// in its native style (image preview, audio waveform with play button, video
    /// thumbnail with tap-to-play).
    ///
    /// **Prend un FICHIER, plus des octets (#7003)** : le corps n'a jamais
    /// transité par la mémoire, il est descendu sur disque et il n'y a qu'à le
    /// renommer avec la bonne extension. `UNNotificationAttachment` déplace
    /// ensuite ce fichier dans son propre magasin ; s'il refuse, on efface —
    /// une extension qui laisse des temporaires derrière elle les paie au
    /// push suivant.
    static func createMessageAttachment(
        fromFile downloadedFile: URL,
        originalURL: URL,
        mimeType: String
    ) -> UNNotificationAttachment? {
        let (ext, typeHint) = Self.fileHints(
            mimeType: mimeType,
            fallbackPathExtension: originalURL.pathExtension
        )
        let tempFile = FileManager.default.temporaryDirectory
            .appendingPathComponent(UUID().uuidString + "." + ext)
        do {
            try FileManager.default.moveItem(at: downloadedFile, to: tempFile)
            var options: [String: Any] = [:]
            if let typeHint {
                options[UNNotificationAttachmentOptionsTypeHintKey] = typeHint
            }
            return try UNNotificationAttachment(
                identifier: UUID().uuidString,
                url: tempFile,
                options: options.isEmpty ? nil : options
            )
        } catch {
            try? FileManager.default.removeItem(at: tempFile)
            try? FileManager.default.removeItem(at: downloadedFile)
            return nil
        }
    }

    /// Maps a payload mime type (or a URL path extension fallback) to a UTI typeHint
    /// and a sensible file extension. Returns ("m4a", "public.audio") for unknown
    /// audio etc. so iOS still treats the attachment as a media of the right family.
    static func fileHints(
        mimeType: String,
        fallbackPathExtension: String
    ) -> (ext: String, typeHint: String?) {
        let normalized = mimeType.lowercased()
        if normalized.hasPrefix("image/") {
            if normalized.contains("png") { return ("png", "public.png") }
            if normalized.contains("gif") { return ("gif", "com.compuserve.gif") }
            if normalized.contains("webp") { return ("webp", "org.webmproject.webp") }
            if normalized.contains("heic") { return ("heic", "public.heic") }
            if normalized.contains("heif") { return ("heif", "public.heif") }
            return ("jpg", "public.jpeg")
        }
        if normalized.hasPrefix("audio/") {
            if normalized.contains("m4a") || normalized.contains("mp4a") || normalized.contains("aac") {
                return ("m4a", "com.apple.m4a-audio")
            }
            if normalized.contains("mp3") || normalized.contains("mpeg") {
                return ("mp3", "public.mp3")
            }
            if normalized.contains("wav") {
                return ("wav", "com.microsoft.waveform-audio")
            }
            if normalized.contains("ogg") {
                return ("ogg", "public.audio")
            }
            return ("m4a", "public.audio")
        }
        if normalized.hasPrefix("video/") {
            if normalized.contains("quicktime") || normalized.contains("mov") {
                return ("mov", "com.apple.quicktime-movie")
            }
            return ("mp4", "public.mpeg-4")
        }
        let ext = fallbackPathExtension.isEmpty ? "bin" : fallbackPathExtension
        return (ext, nil)
    }
}
