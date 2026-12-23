import Testing
import Foundation

/// #24850 — l'en-tête déplié d'une fiche : « @pseudo · depuis … », puis l'heure chez la personne juste en dessous,
/// suivie de « Vu il y a … » (demande porteur du 2026-12-20), puis sa ville. Le cercle commun n'y est plus : l'avatar le porte, la barre repliée le reprend.
@Suite("L'en-tête déplié du profil")
struct ProfileHeaderLayoutSourceGuardTests {

    private static func source(_ relative: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(relative), encoding: .utf8)
    }

    private static func body(of declaration: String, in source: String) -> Substring {
        guard let start = source.range(of: declaration) else { return "" }
        let rest = source[start.upperBound...]
        let end = rest.range(of: "\n    }\n")?.upperBound ?? rest.endIndex
        return rest[..<end]
    }

    @Test("« vu il y a » suit l'heure chez la personne, plus la ligne du pseudo")
    func seenText_followsTheLocalTime() throws {
        let header = try Self.source("Sources/MeeshyUI/Profile/UserProfileSheet+Header.swift")
        #expect(!header.contains("seen: heroSeenText"))
        let line = Self.body(of: "var heroStatusLine: some View {", in: header)
        let clock = try #require(line.range(of: "ProfileVitrineCopy.localTime"))
        // Le texte est lu UNE fois en tête de la ligne (`let seen = heroSeenText`) : l'ordre se juge là où il est RENDU.
        #expect(line.contains("heroSeenText"))
        let seen = try #require(line.range(of: "Text(verbatim: seen)"))
        let city = try #require(line.range(of: "displayUser.city {"))
        #expect(clock.lowerBound < seen.lowerBound)
        #expect(seen.lowerBound < city.lowerBound)
    }

    @Test("sous la ligne du pseudo : l'heure chez la personne, sans pilule de cercle")
    func details_putTheLocalTimeFirst_andNoRelationPill() throws {
        let header = try Self.source("Sources/MeeshyUI/Profile/UserProfileSheet+Header.swift")
        let details = Self.body(of: "var heroDetails: some View {", in: header)
        #expect(!details.isEmpty)
        #expect(!details.contains("relationPillSlot"))
        let line = Self.body(of: "var heroStatusLine: some View {", in: header)
        let clock = try #require(line.range(of: "ProfileVitrineCopy.localTime"))
        let city = try #require(line.range(of: "displayUser.city {"))
        #expect(clock.lowerBound < city.lowerBound)
        #expect(!line.contains("presence"))
        #expect(Self.body(of: "func heroTrailing(progress: Double)", in: header).contains("relationPillSlot"))
    }

    @Test("l'heure chez la personne n'est plus une puce")
    func chips_noLongerCarryTheLocalTime() throws {
        let chips = try Self.source("Sources/MeeshyUI/Profile/ProfileVitrineIdentity.swift")
        #expect(!chips.contains("ProfileVitrineCopy.localTime"))
    }
}
