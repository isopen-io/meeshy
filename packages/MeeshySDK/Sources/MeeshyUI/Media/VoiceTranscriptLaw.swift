import Foundation
import MeeshySDK

/// **La transcription d'un vocal** (#26780) : les langues que sa rangée de drapeaux offre, ce que ces drapeaux rendent
/// inutile, et ce qu'on lit d'elle quand elle est longue. Miroir de `packages/shared/utils/voice-transcript.ts` (jumeau
/// Kotlin : `VoiceTranscriptLaw`), éprouvé par les vecteurs `voice-languages`, `voice-flags-offer` et `transcript-fold`.
/// Toute évolution touche les trois.
nonisolated public enum VoiceTranscriptLaw {

    /// Au-delà, une transcription se replie. En unités UTF-16 : un compte de mots ne dirait rien du chinois ni du thaï.
    public static let longTranscriptThreshold = 255

    public nonisolated struct Folded: Equatable, Sendable {
        public let isLong: Bool
        /// `shown[i]` est le segment `i`, entier ou coupé : son index et ses bornes restent ceux de la transcription.
        public let shown: [String]
    }

    /// La langue parlée, puis chaque piste traduite, une fois par langue et rangées par langue. Moins de deux langues :
    /// aucune, il n'y a rien à choisir.
    public static func languages(origin: String?, tracks: [String]) -> [String] {
        guard let origin, !isBlank(origin) else { return [] }
        let sorted = tracks
            .filter { !isBlank($0) }
            .map { (key: MeeshyUser.normalizeLanguageForDedup($0), code: $0) }
            .sorted { ($0.key, $0.code) < ($1.key, $1.code) }
        var offered: Set<String> = [MeeshyUser.normalizeLanguageForDedup(origin)]
        let translated = sorted.filter { offered.insert($0.key).inserted }.map { $0.code }
        return translated.isEmpty ? [] : [origin] + translated
    }

    /// Un drapeau du lecteur fait déjà ce que ferait la marque du message : elle s'efface, une langue ne se montre pas deux
    /// fois sous un même vocal. Une langue sans piste n'a pas de drapeau au lecteur, et le drapeau de l'original n'y ramène
    /// que d'une piste traduite : la marque reste alors, seule à le faire.
    /// - Parameters:
    ///   - heard: la langue de la version qu'on entend ; inconnue, le retour à l'original n'est pas offert.
    ///   - languages: la rangée de drapeaux du lecteur, telle que `languages(origin:tracks:)` la rend.
    public static func flagsOffer(_ action: TranslationAction, heard: String?, languages: [String]) -> Bool {
        switch action {
        case .none:
            return false
        case .showOriginal:
            guard let heard else { return false }
            return languages.dropFirst().contains { MeeshyUser.isSameLanguage($0, heard) }
        case .translate(let language, _, _, _):
            return languages.contains { MeeshyUser.isSameLanguage($0, language) }
        }
    }

    /// Ce qui se lit de la transcription repliée ; courte, elle se rend telle quelle.
    public static func fold(_ segments: [String]) -> Folded {
        var used = 0
        for (index, segment) in segments.enumerated() {
            let text = segment.trimmingCharacters(in: .whitespacesAndNewlines)
            guard !text.isEmpty else { continue }
            let whole = used + (used == 0 ? 0 : 1) + text.utf16.count
            guard whole <= longTranscriptThreshold else {
                return Folded(isLong: true, shown: ended(segments[..<index], by: cut(text, used: used)))
            }
            used = whole
        }
        return Folded(isLong: false, shown: segments)
    }

    private static func ended(_ whole: ArraySlice<String>, by cut: String) -> [String] {
        var shown = Array(whole) + (cut.isEmpty ? [] : [cut])
        guard let last = shown.popLast() else { return shown }
        shown.append(trimmedEnd(last) + "\u{2026}")
        return shown
    }

    /// Au mot ; net seulement quand il n'y a pas de mot où couper et que presque rien ne se lirait sans lui.
    private static func cut(_ text: String, used: Int) -> String {
        let room = longTranscriptThreshold - used - (used == 0 ? 0 : 1)
        let words = cutAtWord(text, room: room)
        return words.isEmpty && used * 2 < longTranscriptThreshold ? cutClean(text, room: room) : words
    }

    private static func cutAtWord(_ text: String, room: Int) -> String {
        let units = Array(text.utf16.prefix(max(0, room + 1)))
        guard let blank = units.lastIndex(where: { isBlank($0) }) else { return "" }
        return trimmedEnd(String(decoding: units[..<blank], as: UTF16.self))
    }

    private static func cutClean(_ text: String, room: Int) -> String {
        let units = Array(text.utf16.prefix(room))
        let splitsPair = units.last.map { UTF16.isLeadSurrogate($0) } ?? false
        return String(decoding: units.prefix(splitsPair ? room - 1 : room), as: UTF16.self)
    }

    private static func trimmedEnd(_ text: String) -> String {
        text.lastIndex(where: { !$0.isWhitespace }).map { String(text[...$0]) } ?? ""
    }

    private static func isBlank(_ code: String) -> Bool {
        code.allSatisfy { $0.isWhitespace }
    }

    private static func isBlank(_ unit: UInt16) -> Bool {
        Unicode.Scalar(unit)?.properties.isWhitespace ?? false
    }
}
