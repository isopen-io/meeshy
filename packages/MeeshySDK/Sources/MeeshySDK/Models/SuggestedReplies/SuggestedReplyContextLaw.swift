import Foundation

// MARK: - La loi du contexte des réponses suggérées (#22901)

/// **Le modèle reçoit exactement ce que l'écran a servi au lecteur, dans la langue où il
/// l'a lu, et l'oublie quand l'écran l'oublie** — miroir à l'identique de
/// `packages/shared/utils/suggested-replies/context.ts`.
///
/// | élément | entre si |
/// |---|---|
/// | événement système | jamais |
/// | supprimé, expiré | jamais |
/// | chiffré de bout en bout | déchiffré sur cet appareil (`witness.decrypted`) |
/// | vue unique | ouverte pendant cette visite (`witness.opened`) |
/// | flamme à durée ou après lecture | affichée pendant cette visite (`witness.displayed`) |
/// | flouté, voilé | révélé pendant cette visite (`witness.revealed`) |
/// | tout le reste | toujours |
///
/// FERMÉE PAR DÉFAUT : un élément qui cumule plusieurs protections doit les avoir toutes
/// levées. Les locuteurs deviennent `Me`, `A`, `B`… : aucun nom n'entre dans le prompt.
public enum SuggestedReplyContextLaw {

    /// L'élément est-il protégé, c'est-à-dire n'entre-t-il que par le témoin ?
    public static func isProtected(_ item: SuggestedReplyThreadItem) -> Bool {
        item.nature != .ordinary || item.blurred || item.endToEnd
    }

    public static func isExpired(_ item: SuggestedReplyThreadItem, now: Int64) -> Bool {
        guard let expiresAt = item.expiresAt else { return false }
        return expiresAt <= now
    }

    /// L'élément peut-il entrer dans le contexte, au vu de ce que cette visite en a fait ?
    public static func isAdmitted(_ item: SuggestedReplyThreadItem, witness: SuggestedReplyWitness, now: Int64) -> Bool {
        if item.role == .system || item.deleted || isExpired(item, now: now) { return false }
        if item.endToEnd && !witness.decrypted.contains(item.id) { return false }
        if item.nature == .viewOnce && !witness.opened.contains(item.id) { return false }
        let isFlame = item.nature == .timedFlame || item.nature == .afterReadFlame
        if isFlame && !witness.displayed.contains(item.id) { return false }
        if item.blurred && !witness.revealed.contains(item.id) { return false }
        return true
    }

    /// Ce que l'entrée dit au modèle : le texte servi, précédé d'un marqueur pour un média.
    public static func renderEntryText(_ item: SuggestedReplyThreadItem) -> String? {
        let text = capWords(SuggestedReplyText.trimmed(item.text ?? ""))
        guard let mark = marker(for: item) else { return text.isEmpty ? nil : text }
        return text.isEmpty ? mark : "\(mark) \"\(text)\""
    }

    public static func build(
        items: [SuggestedReplyThreadItem],
        witness: SuggestedReplyWitness,
        now: Int64
    ) -> SuggestedReplyContext {
        let window = admittedWindow(items: items, witness: witness, now: now)
        var labels: [String: String] = [:]
        let entries = window.map { admitted -> SuggestedReplyContextEntry in
            guard admitted.item.role != .me else {
                return SuggestedReplyContextEntry(speaker: "Me", text: admitted.text, language: admitted.item.language)
            }
            let speaker = labels[admitted.item.speaker] ?? label(labels.count)
            labels[admitted.item.speaker] = speaker
            return SuggestedReplyContextEntry(speaker: speaker, text: admitted.text, language: admitted.item.language)
        }
        return SuggestedReplyContext(
            entries: entries,
            protectedIds: window.map(\.item).filter(isProtected).map(\.id),
            expiresAt: window.compactMap(\.item.expiresAt).min()
        )
    }

    // MARK: La fenêtre

    private struct Admitted {
        let item: SuggestedReplyThreadItem
        let text: String
    }

    /// Du plus récent au plus ancien, jusqu'à dix messages reçus ou seize entrées.
    private static func admittedWindow(items: [SuggestedReplyThreadItem], witness: SuggestedReplyWitness, now: Int64) -> [Admitted] {
        var window: [Admitted] = []
        var received = 0
        for item in items.reversed() {
            if received >= SuggestedReplyCatalog.contextReceived { break }
            if window.count >= SuggestedReplyCatalog.contextEntries { break }
            guard isAdmitted(item, witness: witness, now: now), let text = renderEntryText(item) else { continue }
            window.insert(Admitted(item: item, text: text), at: 0)
            if item.role == .other { received += 1 }
        }
        return window
    }

    private static func label(_ index: Int) -> String {
        guard index < 26, let scalar = Unicode.Scalar(UInt32(65 + index)) else { return "S\(index + 1)" }
        return String(Character(scalar))
    }

    private static func capWords(_ text: String) -> String {
        let words = SuggestedReplyText.words(text)
        let limit = SuggestedReplyCatalog.contextWords
        guard words.count > limit else { return words.joined(separator: " ") }
        return words.prefix(limit).joined(separator: " ") + "…"
    }

    /// Le marqueur d'un média ; un texte n'en a pas.
    private static func marker(for item: SuggestedReplyThreadItem) -> String? {
        switch item.kind {
        case .text: return nil
        case .voice: return duration(item.durationSeconds).map { "[voice \($0)]" } ?? "[voice]"
        case .image: return "[photo]"
        case .video: return "[video]"
        case .sticker: return "[sticker]"
        case .location: return "[location]"
        case .missedCall: return "[missed call]"
        case .file: return "[file]"
        }
    }

    /// `m:ss` en chiffres latins quelle que soit la langue de l'appareil : c'est le modèle qui le lit. Rien pour une durée
    /// absente, infinie, négative ou au-delà de ce qu'un entier représente sans perte (2^53 secondes).
    private static func duration(_ seconds: Double?) -> String? {
        guard let seconds, seconds.isFinite, seconds >= 0, seconds < 9_007_199_254_740_992 else { return nil }
        return MediaFormat.duration(seconds, locale: Locale(identifier: "en_US_POSIX"))
    }
}
