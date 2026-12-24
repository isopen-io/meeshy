import Foundation

/// **Le document qu'une carte peut peindre** (#26305) — sa première page. Miroir Android : `CardDocument`.
public enum MessageCardDocument {

    /// Une page A4 debout, tant que le document n'a pas dit la sienne.
    public static let pageAspect = 210.0 / 297.0

    /// Ce qu'une page de texte lit au plus : la suite ne s'y verrait pas.
    public static let maxTextBytes = 16 * 1024

    public static func isPDF(mimeType: String) -> Bool { AttachmentKind(mimeType: base(mimeType)) == .pdf }

    public static func isPaintable(mimeType: String) -> Bool {
        let type = base(mimeType)
        guard !unreadable.contains(type) else { return false }
        switch AttachmentKind(mimeType: type) {
        case .pdf, .text, .code: return true
        default: return type == "text/csv"
        }
    }

    /// Du texte dont les octets bruts ne disent rien à un lecteur : une carte de visite, un RTF.
    private static let unreadable: Set<String> = ["text/vcard", "text/x-vcard", "text/directory", "text/rtf"]

    /// Le texte de la page, ou `nil` pour des octets qui n'en sont pas. Une coupe au milieu d'un caractère le retire.
    public static func text(of bytes: Data) -> String? {
        guard !bytes.isEmpty, !bytes.contains(0) else { return nil }
        for dropped in 0...min(3, bytes.count - 1) {
            if let text = String(data: bytes.dropLast(dropped), encoding: .utf8) { return text }
        }
        return nil
    }

    private static func base(_ mimeType: String) -> String {
        mimeType.split(separator: ";").first.map { $0.trimmingCharacters(in: .whitespaces).lowercased() } ?? ""
    }
}
