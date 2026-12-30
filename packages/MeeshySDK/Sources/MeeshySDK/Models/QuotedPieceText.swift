import Foundation

/// Ce qu'une pièce citée dit d'elle-même quand le message cité n'a pas de texte (#6122, web `pieceTextOf`, Android
/// `QuotedPieceText`) : le contact d'une carte de visite, la transcription d'un vocal, le nom d'un fichier. `nil` ⇒ le
/// libellé du genre suffit : photo, vidéo, lieu, vocal sans transcription. La citation servie et celle que l'app compose
/// avant l'écho lisent cette même règle, pour qu'un message se cite pareil avant et après l'envoi.
///
/// `transcript` est le texte de la piste SERVIE au lecteur, élu par l'appelant. L'appelant retient aussi la pièce
/// protégée, et tout contenu qui disparaît (`ContentExitLaw`) : rien de ce qu'elle contient n'arrive ici.
public enum QuotedPieceText {
    public static func of(mimeType: String, fileName: String, audioKind: AudioKind?, transcript: String?) -> String? {
        if let contact = ContactCardFile.mediaLabel(mimeType: mimeType, fileName: fileName) { return contact }
        if mimeType.hasPrefix("image/") || mimeType.hasPrefix("video/") || mimeType == "application/x-location" { return nil }
        guard mimeType.hasPrefix("audio/") else { return said(fileName) }
        // Un talkie s'écoute et ne se lit pas ; « note.m4a » ne dit rien d'un vocal, un son envoyé comme fichier dit son nom.
        return (audioKind == .talkie ? nil : said(transcript)) ?? (audioKind == .file ? said(fileName) : nil)
    }

    /// L'adresse du fichier, que la base garde avec la citation. Elle porte le nom que son auteur lui a donné : d'un
    /// contenu qui disparaît, seul ce que la citation joue ou peint (photo, vidéo, son) garde la sienne.
    public static func address(_ url: String?, mimeType: String, nature: ContentExitLaw.Nature) -> String? {
        guard let url, !url.isEmpty else { return nil }
        return nature == .ordinary || AttachmentKind(mimeType: mimeType).isMedia ? url : nil
    }

    private static func said(_ text: String?) -> String? {
        let trimmed = (text ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
        return trimmed.isEmpty ? nil : trimmed
    }
}

public extension APIMessageAttachment {
    /// Le nom que l'auteur a donné à cette pièce, sinon celui qui est servi.
    var quotedFileName: String {
        [originalName, fileName].compactMap { $0 }.first { !$0.isEmpty } ?? ""
    }

    /// La transcription servie au lecteur : la première de ses langues qui a un texte, sinon l'originale. Une pièce a SA
    /// transcription et SA langue d'origine ; `fallbackLanguage` (celle du message) ne sert que si elle les tait.
    func servedTranscript(preferredLanguages: [String], fallbackLanguage: String?) -> String? {
        let texts = (translations ?? [:]).compactMapValues { track in
            track.transcription.flatMap { $0.isEmpty ? nil : $0 }
        }
        return PrismTranslationResolver.resolve(
            originalLanguage: transcription?.language ?? fallbackLanguage,
            translations: texts,
            preferredLanguages: preferredLanguages
        )?.text ?? transcription?.resolvedText
    }

    /// La pièce DIT qu'elle n'est pas protégée. Un silence n'est pas une permission : rien d'elle ne se dit alors.
    var declaresItselfOpen: Bool { declaredProtection == false }
}
