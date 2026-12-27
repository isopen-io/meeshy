import XCTest
@testable import Meeshy

/// Vecteurs partagés de la loi de regroupement des messages (#25144, décision
/// porteur 2026-12-20 : « un silence de 3 minutes rompt le regroupement »).
///
/// Le MÊME fichier que la suite vitest de `packages/shared/utils/message-grouping.ts`
/// et que les rejeux web et Android — `packages/shared/fixtures/reading-modes/message-grouping.vectors.json`,
/// copié comme ressource de bundle (`project.yml`, `MeeshyTests.resources`,
/// `../../packages/shared/fixtures`, `type: folder`, déjà câblée : aucune
/// modification de `project.yml` n'est requise). Le fichier est un OBJET
/// (`{ "$format": …, "vectors": […] }`), pas un tableau à la racine — lu avant
/// d'écrire ce décodeur, comme celui de `RiverLaneVectorTests`.
///
/// Ce que le rejeu prouve : `MessageDayGrouping.isGroupHead` et `isGroupTail`,
/// les deux prédicats que la rangée plate ET la bulle lisent, rendent pour
/// chaque suite de messages EXACTEMENT les têtes et les queues écrites à la
/// main dans le vecteur. Le calendrier du lecteur est reconstruit depuis
/// `dayOffsetMinutes` (UTC + décalage fixe, 0 si absent) : un test qui
/// reposerait sur le fuseau du poste serait vert à Paris et rouge en CI.
///
/// **Le piège que les bornes ferment** — la fenêtre se compare en millisecondes
/// ENTIÈRES (`(écart × 1000).rounded() < 180 000`), jamais en secondes
/// flottantes : `Date` porte des fractions de seconde, et un écart de
/// 180,000000119 s lu au pied de la lettre ferait tenir une suite que la loi
/// rompt. Les trois vecteurs `179999 / 180000 / 180001` le gardent des deux
/// côtés de la borne ; leur présence est elle-même vérifiée ci-dessous, sans
/// quoi un fichier amputé de ses bornes resterait vert en ne prouvant plus rien
/// (leçon 257).
///
/// **Nommage** — le nom contient `Message`, un jeton de `FINAL_PHASE_CLASS_PATTERN`
/// (`apps/ios/meeshy.sh`) : la suite rejoint la phase 2 du gate local, avec
/// `MessageDayGroupingTests`, dont elle est le pendant partagé. `@MainActor` :
/// `MessageDayGrouping` suit l'isolation par défaut de l'app (il n'est pas
/// `nonisolated`, voir `MessageListSnapshotPrep`), comme l'est son autre suite.
@MainActor
final class MessageGroupingVectorTests: XCTestCase {

    // MARK: - Enveloppe et formes JSON

    private struct VectorFileJSON: Decodable {
        let vectors: [VectorCase]
    }

    private struct TurnJSON: Decodable {
        let senderId: String
        /// OPTIONNEL, comme côté TS (`isSystem?`) : absent vaut `false`.
        let isSystem: Bool?
        let atMs: Double
    }

    private struct InputJSON: Decodable {
        /// Décalage UTC du calendrier du lecteur, en minutes ; absent vaut 0.
        let dayOffsetMinutes: Double?
        let turns: [TurnJSON]
    }

    private struct ExpectedJSON: Decodable {
        let heads: [Bool]
        let tails: [Bool]
    }

    private struct VectorCase: Decodable {
        let _label: String
        let input: InputJSON
        let expected: ExpectedJSON
    }

    // MARK: - Chargement (bundle de tests)

    private static let resourceBaseName = "message-grouping.vectors"

    /// Fichier introuvable, JSON invalide ou tableau vide ⇒ `XCTFail`
    /// explicite et tableau vide — jamais de vert silencieux à zéro cas
    /// exécuté (leçon 257).
    private static func loadVectors() -> [VectorCase] {
        guard let url = Bundle(for: MessageGroupingVectorTests.self).url(
            forResource: resourceBaseName,
            withExtension: "json",
            subdirectory: "fixtures/reading-modes"
        ) else {
            XCTFail("""
                \(resourceBaseName).json introuvable dans le bundle de tests sous \
                fixtures/reading-modes/. Vérifier la ressource \
                `../../packages/shared/fixtures` (type: folder) dans project.yml, \
                puis `xcodegen generate`.
                """)
            return []
        }

        do {
            let file = try JSONDecoder().decode(VectorFileJSON.self, from: Data(contentsOf: url))
            guard !file.vectors.isEmpty else {
                XCTFail("\(resourceBaseName).json contient ZÉRO cas — jamais de vert silencieux (leçon 257)")
                return []
            }
            return file.vectors
        } catch {
            XCTFail("\(resourceBaseName).json présent mais illisible ou mal formé : \(error)")
            return []
        }
    }

    // MARK: - Projection d'un vecteur dans la loi réelle

    /// Le calendrier du lecteur d'un vecteur : grégorien, UTC + `dayOffsetMinutes`.
    private static func calendar(offsetMinutes: Double?) throws -> Calendar {
        var calendar = Calendar(identifier: .gregorian)
        let seconds = Int(((offsetMinutes ?? 0) * 60).rounded())
        calendar.timeZone = try XCTUnwrap(TimeZone(secondsFromGMT: seconds), "décalage \(seconds) s hors des bornes d'un fuseau")
        return calendar
    }

    private static func candidates(of turns: [TurnJSON]) -> [MessageDayGrouping.GroupCandidate] {
        turns.map { turn in
            MessageDayGrouping.GroupCandidate(
                senderId: turn.senderId,
                isSystem: turn.isSystem ?? false,
                createdAt: Date(timeIntervalSince1970: turn.atMs / 1000)
            )
        }
    }

    /// Les têtes et les queues RENDUES par la loi réelle, message par message —
    /// jamais l'inverse : le test ne réimplémente pas la loi, il en projette
    /// la sortie pour comparaison.
    private static func headsAndTails(
        of turns: [MessageDayGrouping.GroupCandidate],
        calendar: Calendar
    ) -> (heads: [Bool], tails: [Bool]) {
        let heads = turns.indices.map { index in
            MessageDayGrouping.isGroupHead(
                previous: index > 0 ? turns[index - 1] : nil,
                current: turns[index],
                calendar: calendar
            )
        }
        let tails = turns.indices.map { index in
            MessageDayGrouping.isGroupTail(
                current: turns[index],
                next: index + 1 < turns.count ? turns[index + 1] : nil,
                calendar: calendar
            )
        }
        return (heads, tails)
    }

    // MARK: - Garde de harnais (leçon 257)

    /// Re-preuve mécanique : 19 cas, ni plus ni moins. Un changement de ce
    /// compte s'investigue AVANT d'ajuster ce nombre : l'égalité, jamais `>=`,
    /// car un jeu amputé resterait vert.
    ///
    /// **17 → 19 (relecture du lot #25144)** : deux cas que la loi tenait sans
    /// que rien les épingle — une horloge en avance de 200 s (l'écart négatif ne
    /// rompt à AUCUNE amplitude, pas seulement jusqu'à la fenêtre) et un
    /// décalage non entier (+330 : ni cinq ni six heures).
    func test_vectors_fileHoldsExactlyNineteenCases() {
        XCTAssertEqual(
            Self.loadVectors().count, 19,
            "message-grouping.vectors.json ne contient plus 19 cas — investiguer avant d'ajuster."
        )
    }

    /// Les trois vecteurs qui encadrent la borne des 3 minutes sont-ils
    /// présents ? Leur disparition laisserait le rejeu vert sans plus rien
    /// prouver de la fenêtre.
    func test_vectors_keepTheThreeCasesThatBracketTheSilenceBound() {
        let labels = Set(Self.loadVectors().map(\._label))

        XCTAssertTrue(labels.contains("a-179999-ms-la-suite-tient"), "borne basse absente")
        XCTAssertTrue(labels.contains("a-exactement-180000-ms-le-silence-rompt"), "la borne exacte est absente")
        XCTAssertTrue(labels.contains("a-180001-ms-le-silence-rompt"), "borne haute absente")
    }

    /// Les vecteurs EXERCENT-ils les trois autres dimensions de la loi ? Un
    /// jeu amputé de ses minuits, de ses avis système ou de son expéditeur
    /// sans identifiant repasserait au vert en ne les gardant plus.
    func test_vectors_exerciseDayBoundarySystemNoticeAndMissingIdentity() {
        let cases = Self.loadVectors()

        XCTAssertTrue(
            cases.contains { ($0.input.dayOffsetMinutes ?? 0) != 0 },
            "aucun vecteur ne décale le calendrier du lecteur."
        )
        XCTAssertTrue(
            cases.contains { $0.input.turns.contains { $0.isSystem == true } },
            "aucun vecteur ne porte d'avis système."
        )
        XCTAssertTrue(
            cases.contains { $0.input.turns.contains { $0.senderId.isEmpty } },
            "aucun vecteur ne porte d'expéditeur sans identifiant."
        )
    }

    // MARK: - Rejeu

    func test_isGroupHeadAndTail_matchTheSharedVectors() throws {
        let cases = Self.loadVectors()
        XCTAssertFalse(cases.isEmpty, "aucun vecteur chargé — voir test_vectors_fileHoldsExactlyNineteenCases")

        for testCase in cases {
            let calendar = try Self.calendar(offsetMinutes: testCase.input.dayOffsetMinutes)
            let actual = Self.headsAndTails(of: Self.candidates(of: testCase.input.turns), calendar: calendar)

            XCTAssertEqual(actual.heads, testCase.expected.heads, "[\(testCase._label)] têtes de suite")
            XCTAssertEqual(actual.tails, testCase.expected.tails, "[\(testCase._label)] queues de suite")
        }
    }

    /// Chaque vecteur donne autant de têtes que de queues que de messages : un
    /// fichier dont une ligne serait plus courte que ses tours ferait rejouer
    /// `zip` sur un préfixe et passer pour vert.
    func test_vectors_everyExpectedRowCoversEveryTurn() {
        for testCase in Self.loadVectors() {
            let count = testCase.input.turns.count
            XCTAssertEqual(testCase.expected.heads.count, count, "[\(testCase._label)] têtes attendues")
            XCTAssertEqual(testCase.expected.tails.count, count, "[\(testCase._label)] queues attendues")
        }
    }
}
