import XCTest

/// Cliquet de la doctrine écrite sur `HapticFeedback` : un toucher de bouton,
/// une feuille qui s'ouvre ou une page qui tourne ne vibrent pas. Les impacts
/// qui restent servent un appui long, un seuil de glisser, un enregistrement
/// ou le cran d'un sélecteur ; le compte ne peut que baisser.
final class HapticDoctrineRatchetTests: XCTestCase {

    private static let ceilings: [(call: String, max: Int)] = [
        ("HapticFeedback.light()", 105),
        ("HapticFeedback.medium()", 63),
    ]

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Architecture
            .deletingLastPathComponent()   // Unit
            .deletingLastPathComponent()   // MeeshyTests
            .deletingLastPathComponent()   // ios
            .deletingLastPathComponent()   // apps
            .deletingLastPathComponent()
    }

    private static let scannedRoots = [
        "apps/ios/Meeshy",
        "apps/ios/MeeshyShareExtension",
        "packages/MeeshySDK/Sources",
    ]

    private func sources() throws -> [String] {
        try Self.scannedRoots.flatMap { root -> [String] in
            let url = Self.repoRoot.appendingPathComponent(root)
            guard FileManager.default.fileExists(atPath: url.path) else { return [] }
            let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: url, includingPropertiesForKeys: nil))
            return enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" && $0.lastPathComponent != "HapticFeedback.swift" }
                .compactMap { try? String(contentsOf: $0, encoding: .utf8) }
        }
    }

    func test_scan_readsTheAppAndTheSDK() throws {
        XCTAssertGreaterThan(try sources().count, 1_000, "le balayage doit lire l'app et le SDK, sinon il ne mesure rien")
    }

    /// #25289 — la prise vocale vibre à son basculement, par `recordingHaptics` posé sur l'interface qui l'observe.
    /// Un hôte qui ajoute la sienne au démarrage double la voix de début (deux impacts au même instant).
    func test_startRecording_hostAddsNoHapticOfItsOwn() throws {
        let offenders = try sources().flatMap { text -> [String] in
            let lines = text.components(separatedBy: .newlines)
            return lines.indices.compactMap { index -> String? in
                guard lines[index].contains(".startRecording()") else { return nil }
                let window = lines[index...min(index + 1, lines.count - 1)]
                return window.contains { $0.contains("HapticFeedback.") } ? lines[index].trimmingCharacters(in: .whitespaces) : nil
            }
        }
        XCTAssertEqual(offenders, [], "le début d'une prise vibre par recordingHaptics, jamais par l'hôte qui la démarre")
    }

    func test_impactHaptics_neverGrowBeyondTheirCeiling() throws {
        let corpus = try sources()
        for (call, max) in Self.ceilings {
            let count = corpus.reduce(0) { $0 + $1.components(separatedBy: call).count - 1 }
            XCTAssertLessThanOrEqual(count, max,
                "\(call) : \(count) sites pour un plafond de \(max). Un toucher de bouton, une feuille ou un onglet ne vibrent pas (doctrine de HapticFeedback).")
        }
    }
}
