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
///
/// LES EXEMPLES DE TON (D11, #26783) viennent du SEUL fil reçu ici : mes messages texte,
/// admis, de un à douze mots, sans doublon, du plus récent au plus ancien, cinq au plus, et
/// aucun s'il y en a moins de deux. Un contenu qui meurt ne sert jamais d'ancre ; un message
/// chiffré déchiffré ici en sert, et la suggestion meurt avec lui comme avec la fenêtre.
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
        let examples = styleExamples(items: items, witness: witness, now: now)
        let windowProtected = window.map(\.item).filter(isProtected).map(\.id)
        let examplesProtected = examples.map(\.item)
            .filter { isProtected($0) && !windowProtected.contains($0.id) }
            .map(\.id)
        return SuggestedReplyContext(
            entries: entries,
            styleExamples: examples.map(\.text),
            protectedIds: windowProtected + examplesProtected,
            expiresAt: window.compactMap(\.item.expiresAt).min()
        )
    }

    // MARK: Les exemples de ton

    private static func styleExampleText(_ item: SuggestedReplyThreadItem, witness: SuggestedReplyWitness, now: Int64) -> String? {
        guard item.role == .me, item.kind == .text, item.nature == .ordinary, !item.blurred, item.expiresAt == nil,
              isAdmitted(item, witness: witness, now: now) else { return nil }
        let words = SuggestedReplyText.words(item.text ?? "")
        guard !words.isEmpty, words.count <= SuggestedReplyCatalog.styleWords else { return nil }
        return words.joined(separator: " ")
    }

    /// Du plus récent au plus ancien, cinq au plus, sans doublon ; moins de deux ⇒ aucun.
    private static func styleExamples(items: [SuggestedReplyThreadItem], witness: SuggestedReplyWitness, now: Int64) -> [Admitted] {
        var picked: [Admitted] = []
        for item in items.reversed() where picked.count < SuggestedReplyCatalog.styleExamples {
            guard let text = styleExampleText(item, witness: witness, now: now),
                  !picked.contains(where: { $0.text == text }) else { continue }
            picked.append(Admitted(item: item, text: text))
        }
        return picked.count >= SuggestedReplyCatalog.styleExamplesMin ? picked : []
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

    /// `m:ss`, ou rien pour une durée absente, infinie, négative ou au-delà de ce qu'un
    /// entier représente sans perte (2^53 secondes).
    private static func duration(_ seconds: Double?) -> String? {
        guard let seconds, seconds.isFinite, seconds >= 0, seconds < 9_007_199_254_740_992 else { return nil }
        let whole = Int64(seconds.rounded(.down))
        let remainder = whole % 60
        return "\(whole / 60):" + (remainder < 10 ? "0\(remainder)" : "\(remainder)")
    }
}
