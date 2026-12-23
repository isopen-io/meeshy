import XCTest

/// #26027 — le parcours du Kernel est fait du kit : aucun fond, bouton, interrupteur ni indicateur nu n'y revient.
final class KernelSetupKitGuardTests: XCTestCase {
    private static let folder = URL(fileURLWithPath: #filePath)
        .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        .appendingPathComponent("Meeshy/Features/Kernel")

    private static func sources() throws -> [(name: String, code: String)] {
        try FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
            .filter { $0.pathExtension == "swift" }
            .filter { $0.lastPathComponent.hasPrefix("KernelSetup") || $0.lastPathComponent.hasPrefix("KernelIntro") }
            .map { ($0.lastPathComponent, try String(contentsOf: $0, encoding: .utf8)) }
    }

    func test_setupScreens_useNoBareControlNorHandMadeCard() throws {
        let files = try Self.sources()
        XCTAssertGreaterThanOrEqual(files.count, 10)
        let banned = [#"(?<![A-Za-z])RoundedRectangle\("#, #"(?<![A-Za-z])Toggle\("#, #"(?<![A-Za-z])Button\("#, #"(?<![A-Za-z])Button \{"#,
                      #"(?<![A-Za-z])ProgressView\("#, #"secondarySystemBackground"#, #"KernelSetupCard"#, #"KernelStrengthBar"#, #"KernelCheckboxStyle"#]
        for file in files {
            for pattern in banned {
                XCTAssertNil(file.code.range(of: pattern, options: .regularExpression), "\(file.name) : « \(pattern) » a son composant dans le kit")
            }
        }
    }
}
