import Foundation
import Testing
@testable import MeeshySDK

/// Rejeu iOS de la durée de vie des messages (#26334) sur
/// `packages/shared/fixtures/message-lifetime.vectors.json`, lu dans le dépôt.
/// Sur divergence, c'est le TypeScript qui a raison : le miroir bouge, jamais le vecteur.
@Suite("MessageLifetime — les durées offertes, admises et dites (#26334)")
struct MessageLifetimeVectorTests {

    private struct File: Decodable {
        struct Bounds: Decodable { let min: Int; let max: Int; let step: Int }
        struct Admission: Decodable { let _label: String; let input: Double; let expected: Bool }
        struct Part: Decodable { let value: Int; let unit: String }
        struct Spelling: Decodable { let parts: [Part]; let approximate: Bool }
        struct Display: Decodable { let _label: String; let input: Double; let expected: Spelling? }

        let presetsSeconds: [Int]
        let bounds: Bounds
        let admission: [Admission]
        let display: [Display]
    }

    private static func file() throws -> File {
        try JSONDecoder().decode(File.self, from: ActionPolicyVectorFixtures.sharedData("packages/shared/fixtures/message-lifetime.vectors.json"))
    }

    @Test("les durées proposées, dans l'ordre, et les bornes")
    func presetsAndBounds() throws {
        let file = try Self.file()
        #expect(MessageLifetime.presetsSeconds == file.presetsSeconds)
        #expect(MessageLifetime.boundsSeconds == file.bounds.min...file.bounds.max)
        #expect(MessageLifetime.stepSeconds == file.bounds.step)
    }

    @Test("ce qu'un réglage admet : des minutes entières, d'une minute à cinq ans")
    func admission() throws {
        let vectors = try Self.file().admission
        #expect(vectors.count >= 17, "jamais de vert silencieux")
        for vector in vectors {
            let admitted = Int(exactly: vector.input).map(MessageLifetime.admits(seconds:)) ?? false
            #expect(admitted == vector.expected, "\(vector._label)")
        }
        #expect(MessageLifetime.presetsSeconds.allSatisfy(MessageLifetime.admits(seconds:)))
    }

    @Test("une durée se dit par ses deux plus grandes unités, « ≈ » quand il en reste")
    func display() throws {
        let vectors = try Self.file().display
        #expect(vectors.count >= 33, "jamais de vert silencieux")
        for vector in vectors {
            let spelled = Int(exactly: vector.input).flatMap(MessageLifetime.spelling(minutes:))
            #expect(spelled?.parts.map(\.value) == vector.expected?.parts.map(\.value), "\(vector._label)")
            #expect(spelled?.parts.map(\.unit.rawValue) == vector.expected?.parts.map(\.unit), "\(vector._label)")
            #expect(spelled?.approximate == vector.expected?.approximate, "\(vector._label)")
        }
    }

    @Test("en secondes, une durée qui n'est pas un nombre entier de minutes ne se dit pas")
    func spellingFromSeconds() {
        #expect(MessageLifetime.spelling(seconds: 3_600) == .init(parts: [.init(value: 1, unit: .hour)], approximate: false))
        #expect(MessageLifetime.spelling(seconds: 3_601) == nil)
        #expect(MessageLifetime.spelling(seconds: 0) == nil)
    }
}

/// Les mots d'une durée dans les sept langues : `formatMessageLifetime`
/// (`packages/shared/utils/conversation-preview-strings.ts`) pour la phrase de
/// l'avis, et la forme courte de l'en-tête et des puces (planche #26338).
@Suite("MessageLifetimeText — une durée se dit dans la langue du lecteur (#26334)")
struct MessageLifetimeTextTests {

    private static let hour = 3_600
    private static let day = 86_400
    private static let month = 2_592_000
    private static let year = 31_536_000

    /// Les espaces insécables se lisent comme des espaces : seul le mot se juge ici.
    private static func plain(_ seconds: Int, _ language: String?, _ style: MessageLifetimeText.Style = .phrase) -> String? {
        MessageLifetimeText.text(seconds: seconds, language: language, style: style)?
            .replacingOccurrences(of: "\u{00A0}", with: " ")
            .replacingOccurrences(of: "\u{202F}", with: " ")
    }

    @Test("les neuf durées proposées, en français, telles que la phrase du fil les dit")
    func frenchPresetsInTheSentence() {
        #expect(MessageLifetime.presetsSeconds.map { Self.plain($0, "fr") }
            == ["30 min", "1 h", "12 h", "24 h", "7 jours", "1 mois", "3 mois", "9 mois", "1 an"])
    }

    @Test("l'en-tête et les puces disent la forme courte de la planche")
    func frenchPresetsInTheHeader() {
        #expect(MessageLifetime.presetsSeconds.map { Self.plain($0, "fr", .compact) }
            == ["30 min", "1 h", "12 h", "24 h", "7 j", "1 mois", "3 mois", "9 mois", "1 an"])
    }

    @Test("en arabe, la forme courte est celle de la planche : l'unité seule pour un")
    func arabicPresetsInTheHeader() {
        #expect(MessageLifetime.presetsSeconds.map { Self.plain($0, "ar", .compact) }
            == ["30 دقيقة", "ساعة", "12 ساعة", "24 ساعة", "7 أيام", "شهر", "3 أشهر", "9 أشهر", "سنة"])
    }

    @Test("deux unités se suivent, et « ≈ » précède un compte qui ne tombe pas juste")
    func twoUnitsAndApproximation() {
        #expect(Self.plain(90 * 60, "fr") == "1 h 30 min")
        #expect(Self.plain(100_000 * 60, "fr") == "≈ 2 mois 9 jours")
        #expect(Self.plain(100_000 * 60, "fr", .compact) == "≈ 2 mois 9 j")
        #expect(Self.plain(784_800 * 60, "fr") == "1 an 6 mois")
    }

    @Test("le singulier et le pluriel des sept langues", arguments: [
        ("fr", ["1 an", "2 ans", "1 mois", "2 mois", "1 jour", "2 jours", "1 h", "1 min"]),
        ("en", ["1 year", "2 years", "1 month", "2 months", "1 day", "2 days", "1 hr", "1 min"]),
        ("es", ["1 año", "2 años", "1 mes", "2 meses", "1 día", "2 días", "1 h", "1 min"]),
        ("pt", ["1 ano", "2 anos", "1 mês", "2 meses", "1 dia", "2 dias", "1 h", "1 min"]),
        ("de", ["1 Jahr", "2 Jahre", "1 Monat", "2 Monate", "1 Tag", "2 Tage", "1 Std.", "1 Min."]),
        ("it", ["1 anno", "2 anni", "1 mese", "2 mesi", "1 giorno", "2 giorni", "1 h", "1 min"]),
        ("ar", ["سنة", "سنتان", "شهر", "شهران", "يوم", "يومان", "1 س", "1 د"]),
    ])
    func everyLanguageCounts(_ language: String, _ expected: [String]) {
        // Un jour tout juste se dit « 24 h » : le singulier du jour se lit sur un jour et une heure.
        let spoken = [
            Self.plain(Self.year, language), Self.plain(2 * Self.year, language),
            Self.plain(Self.month, language), Self.plain(2 * Self.month, language),
            Self.plain(Self.day + Self.hour, language), Self.plain(2 * Self.day, language),
            Self.plain(Self.hour, language), Self.plain(60, language),
        ]
        for (text, words) in zip(spoken, expected) {
            #expect(text == words || text?.hasPrefix("\(words) ") == true, "\(language) : \(text ?? "nil") au lieu de \(words)")
        }
        #expect(spoken.count == expected.count)
    }

    @Test("l'arabe compte au duel, au pluriel de trois à dix, puis au singulier")
    func arabicPlurals() {
        #expect(Self.plain(3 * Self.day, "ar") == "3 أيام")
        #expect(Self.plain(11 * Self.day, "ar") == "11 يومًا")
        #expect(Self.plain(11 * Self.month, "ar") == "11 شهرًا")
        #expect(Self.plain(12 * Self.year, "ar") == "12 سنة")
        #expect(Self.plain(2 * Self.hour, "ar", .compact) == "ساعتان")
        #expect(Self.plain(3 * Self.hour, "ar", .compact) == "3 ساعات")
        #expect(Self.plain(2 * 60, "ar", .compact) == "دقيقتان")
        #expect(Self.plain(5 * 60, "ar", .compact) == "5 دقائق")
    }

    @Test("une langue régionale se réduit à la sienne, hors catalogue ⇒ français, une durée illisible ne se dit pas")
    func fallbacks() {
        #expect(Self.plain(7 * Self.day, "pt-BR") == "7 dias")
        #expect(Self.plain(7 * Self.day, "nl") == "7 jours")
        #expect(Self.plain(7 * Self.day, nil) == "7 jours")
        #expect(MessageLifetimeText.text(seconds: 0, language: "fr") == nil)
        #expect(MessageLifetimeText.text(seconds: 61, language: "fr") == nil)
    }
}
