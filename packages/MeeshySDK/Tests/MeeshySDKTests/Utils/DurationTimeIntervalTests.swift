import Testing
import Foundation
@testable import MeeshySDK

/// #20726 — une `Duration` se lit en secondes par UNE source, `Duration.timeInterval`
/// (`Sources/MeeshyCore/Utils/Duration+TimeInterval.swift`). La conversion était écrite
/// trois fois : l'horloge monotone des appels, le temps du retrait de la pilule (K10)
/// et le délai de repos du défilement.
@Suite("Duration.timeInterval")
struct DurationTimeIntervalTests {

    @Test("zéro vaut zéro")
    func zero() {
        #expect(Duration.zero.timeInterval == 0)
    }

    @Test("une seconde et demie vaut 1,5")
    func secondsAndFraction() {
        #expect(Duration.milliseconds(1500).timeInterval == 1.5)
        #expect(Duration(secondsComponent: 2, attosecondsComponent: 500_000_000_000_000_000).timeInterval == 2.5)
    }

    @Test("un intervalle négatif reste négatif : −50 ms vaut −0,05")
    func negative() {
        #expect(abs(Duration.milliseconds(-50).timeInterval + 0.05) < 1e-12)
        #expect(Duration.seconds(-3).timeInterval == -3)
    }

    @Test("les attosecondes comptent")
    func attoseconds() {
        #expect(Duration(secondsComponent: 0, attosecondsComponent: 1).timeInterval == 1e-18)
        #expect(Duration.nanoseconds(1).timeInterval == 1e-9)
    }

    // MARK: - Une seule source

    private static let sourceUnique = "packages/MeeshySDK/Sources/MeeshyCore/Utils/Duration+TimeInterval.swift"

    private static let racines = [
        "packages/MeeshySDK/Sources",
        "apps/ios/Meeshy",
        "apps/ios/MeeshyBroadcastExtension",
        "apps/ios/MeeshyNotificationContentExtension",
        "apps/ios/MeeshyNotificationExtension",
        "apps/ios/MeeshyShareExtension",
        "apps/ios/MeeshyWidgets",
    ]

    /// #20788 — `.components.seconds` tronque la fraction aussi sûrement qu'une lecture
    /// d'attosecondes la recompose à la main : toute lecture des `components` d'une
    /// `Duration` passe par la source unique.
    /// #20996 — la garde lit la PROPRIÉTÉ `.components` (non suivie de `(`, non prolongée
    /// par un identifiant), où que la suite s'écrive : variable intermédiaire,
    /// déstructuration, `.seconds` à la ligne suivante. Les receveurs qui ne sont pas des
    /// `Duration` sont admis par une liste explicite, fichier par fichier.
    private static let receveursAdmis: [String: Set<String>] = [
        "packages/MeeshySDK/Sources/MeeshySDK/Utils/VCardParser.swift": ["property"],
        "apps/ios/Meeshy/Features/Call/Services/CallFrames/CallFrameRenderer+OrnamentPieces.swift": ["color"],
    ]

    private static let motifComponents = #"([A-Za-z_][A-Za-z0-9_]*)?\.(?:components|`components`)(?![A-Za-z0-9_])(?!\s*\()"#

    private static let motifExtensionDuration = #"(?<![A-Za-z0-9_])extension\s+(?:[A-Za-z_][A-Za-z0-9_]*\.)?(?:Duration|DurationProtocol)(?![A-Za-z0-9_.])|(?<![A-Za-z0-9_])extension\s[^\{\n]*(?<![A-Za-z0-9_])where\s[^\{\n]*(?<![A-Za-z0-9_])Self\s*==\s*(?:Swift\.)?Duration(?![A-Za-z0-9_.])"#

    @Test("aucune lecture des components d'une Duration hors de la source unique, dans le SDK comme dans l'app")
    func source_noAttosecondsOutsideTheSource() throws {
        let fichiers = Self.racines.flatMap(Self.sourcesSwift(under:))
        #expect(fichiers.count > 100, "la garde doit balayer les sources réelles")
        let trouvees = try fichiers
            .filter { $0.chemin != Self.sourceUnique }
            .flatMap { fichier in
                let attosecondes = Self.codeLines(fichier.source).filter { $0.contains("attoseconds") }
                let components = try Self.lecturesDeComponents(
                    dans: fichier.source,
                    admis: Self.receveursAdmis[fichier.chemin] ?? []
                )
                return (attosecondes + components).map { "\(fichier.chemin): \($0)" }
            }
        #expect(trouvees == [], "une Duration se lit par Duration.timeInterval")
        let source = try Self.code(Self.sourceUnique)
        #expect(source.contains("var timeInterval: TimeInterval"))
    }

    @Test("chaque receveur admis lit encore des components dans son fichier")
    func source_admittedReceiversAreStillRead() throws {
        for (chemin, receveurs) in Self.receveursAdmis {
            let source = try Self.code(chemin)
            let lectures = try Self.lecturesDeComponents(dans: source, admis: [])
            #expect(!lectures.isEmpty, "\(chemin) n'a plus de lecture admise : la retirer de la liste")
            for receveur in receveurs {
                #expect(try Self.receveurLu(receveur, dans: source), "\(chemin) : \(receveur)")
            }
        }
    }

    @Test("témoin — une lecture des components par une variable intermédiaire est refusée")
    func temoin_intermediateVariableIsRefused() throws {
        let lectures = try Self.lecturesDeComponents(dans: "let p = d.components\nlet s = p.seconds", admis: [])
        #expect(lectures == ["let p = d.components"])
    }

    @Test("témoin — une déstructuration des components est refusée")
    func temoin_tupleDestructuringIsRefused() throws {
        let lectures = try Self.lecturesDeComponents(dans: "let (s, _) = d.components", admis: [])
        #expect(lectures == ["let (s, _) = d.components"])
    }

    @Test("témoin — .components seul en début de ligne, .seconds à la suivante, est refusé")
    func temoin_chainedOnNextLineIsRefused() throws {
        let lectures = try Self.lecturesDeComponents(dans: "let s = d\n    .components\n    .seconds", admis: [])
        #expect(lectures == [".components"])
    }

    @Test("témoin — l'appel de méthode components(…) est admis, espace compris")
    func temoin_methodCallIsAdmitted() throws {
        let source = "let l = text.components(separatedBy: \"\\n\")\nlet m = x.components (separatedBy: \",\")"
        #expect(try Self.lecturesDeComponents(dans: source, admis: []) == [])
    }

    @Test("témoin — les receveurs de la liste admise ne sont pas des Duration")
    func temoin_admittedReceiversAreAdmitted() throws {
        let source = "let a = property.components\nlet b = color.components"
        #expect(try Self.lecturesDeComponents(dans: source, admis: ["property", "color"]) == [])
        #expect(try Self.lecturesDeComponents(dans: source, admis: []).count == 2)
    }

    @Test("témoin — un identifiant qui prolonge components n'est pas un accès à .components")
    func temoin_longerIdentifierIsAdmitted() throws {
        #expect(try Self.lecturesDeComponents(dans: "let a = d.componentsFoo", admis: []) == [])
    }

    @Test("témoin — une lecture des components entre backticks est refusée")
    func temoin_backtickedComponentsIsRefused() throws {
        let lectures = try Self.lecturesDeComponents(dans: "let p = d.`components`", admis: [])
        #expect(lectures == ["let p = d.`components`"])
        #expect(try Self.lecturesDeComponents(dans: "let l = s.`components`(separatedBy: \",\")", admis: []) == [])
    }

    @Test("témoin — un receveur admis n'est lu que s'il lit la propriété, pas la méthode")
    func temoin_admittedReceiverMustBeReadAsProperty() throws {
        #expect(try Self.receveurLu("property", dans: "let a = property.components"))
        #expect(try !Self.receveurLu("property", dans: "let a = property.components(separatedBy: \";\")"))
        #expect(try !Self.receveurLu("property", dans: "let a = color.components"))
    }

    /// #21022 — dans une `extension Duration` ou `extension DurationProtocol`, `components`
    /// se lit sans point : `let parts = components` échappe à la garde des lectures. Hors de
    /// la source unique, aucune extension de ces deux types n'est admise sans être listée.
    private static let extensionsAdmises: Set<String> = []

    @Test("aucune extension de Duration ni de DurationProtocol hors de la source unique")
    func source_noDurationExtensionOutsideTheSource() throws {
        let fichiers = Self.racines.flatMap(Self.sourcesSwift(under:))
        #expect(fichiers.count > 100, "la garde doit balayer les sources réelles")
        let trouvees = try fichiers
            .filter { $0.chemin != Self.sourceUnique && !Self.extensionsAdmises.contains($0.chemin) }
            .flatMap { fichier in try Self.extensionsDeDuration(dans: fichier.source).map { "\(fichier.chemin): \($0)" } }
        #expect(trouvees == [], "une Duration s'étend dans Duration+TimeInterval.swift")
        let balayees = try fichiers.flatMap { fichier in try Self.extensionsDeDuration(dans: fichier.source).map { "\(fichier.chemin): \($0)" } }
        #expect(balayees.contains("\(Self.sourceUnique): public extension Duration {"), "le balayage doit voir la source unique")
        #expect(try Self.extensionsDeDuration(dans: Self.code(Self.sourceUnique)) == ["public extension Duration {"])
    }

    @Test("chaque fichier admis déclare encore une extension de Duration")
    func source_admittedExtensionsStillExist() throws {
        for chemin in Self.extensionsAdmises {
            #expect(try !Self.extensionsDeDuration(dans: Self.code(chemin)).isEmpty, "\(chemin) : la retirer de la liste")
        }
    }

    @Test("témoin — extension Duration, conformance et clause where sont refusées")
    func temoin_durationExtensionsAreRefused() throws {
        let source = "extension Duration {\npublic extension Duration: CustomStringConvertible {}\nextension DurationProtocol where Self == Duration {\n@available(iOS 16, *) extension  Swift.Duration{"
        #expect(try Self.extensionsDeDuration(dans: source) == [
            "extension Duration {",
            "public extension Duration: CustomStringConvertible {}",
            "extension DurationProtocol where Self == Duration {",
            "@available(iOS 16, *) extension  Swift.Duration{",
        ])
    }

    @Test("témoin — l'alias d'une horloge, DurationProtocol qualifié et la contrainte Self == Duration sont refusés")
    func temoin_clockAliasAndSameTypeConstraintAreRefused() throws {
        let source = "extension ContinuousClock.Duration {\nextension Swift.DurationProtocol {\nextension Comparable where Self == Duration {\nextension AdditiveArithmetic where Self == Swift.Duration {"
        #expect(try Self.extensionsDeDuration(dans: source) == [
            "extension ContinuousClock.Duration {",
            "extension Swift.DurationProtocol {",
            "extension Comparable where Self == Duration {",
            "extension AdditiveArithmetic where Self == Swift.Duration {",
        ])
    }

    @Test("témoin — une horloge contrainte sur Duration et un Self d'un autre type sont admis")
    func temoin_otherSameTypeConstraintsAreAdmitted() throws {
        let source = "extension Clock where Duration == Swift.Duration {\nextension Comparable where Self == DurationFormatter {\nextension Foo where Self == Duration.UnitsFormatStyle {"
        #expect(try Self.extensionsDeDuration(dans: source) == [])
    }

    @Test("témoin — un autre type, un type imbriqué et un commentaire ne sont pas des extensions de Duration")
    func temoin_otherExtensionsAreAdmitted() throws {
        let source = "extension DurationFormatter {\nextension Duration.UnitsFormatStyle {\n// extension Duration {\n/// extension DurationProtocol {\nlet extensionDuration = 1"
        #expect(try Self.extensionsDeDuration(dans: source) == [])
    }

    @Test("les trois anciens sites appellent la source unique")
    func source_theThreeSitesCallTheSource() throws {
        let horloge = try Self.code("apps/ios/Meeshy/Features/Call/Services/CallCollaborators/CallLiveClock.swift")
        #expect(horloge.contains("origin.duration(to: ContinuousClock.now).timeInterval"))

        let presence = try Self.code("packages/MeeshySDK/Sources/MeeshyUI/Kit/MeeshyGlassPillPresenceRule.swift")
        #expect(presence.contains("stowedAt.duration(to: now).timeInterval"))

        let defilement = try Self.code("packages/MeeshySDK/Sources/MeeshyUI/Primitives/ScrollMotionVisibility.swift")
        #expect(defilement.contains("settleDelay.timeInterval"))
        #expect(!defilement.contains("func seconds("))
    }

    // MARK: - Aides

    private static var repositoryRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
    }

    private static func codeLines(_ source: String) -> [String] {
        source
            .components(separatedBy: "\n")
            .map { $0.trimmingCharacters(in: .whitespaces) }
            .filter { !$0.hasPrefix("//") }
    }

    static func lecturesDeComponents(dans source: String, admis: Set<String>) throws -> [String] {
        let code = codeLines(source).joined(separator: "\n") as NSString
        let motif = try NSRegularExpression(pattern: motifComponents)
        return motif
            .matches(in: code as String, range: NSRange(location: 0, length: code.length))
            .filter { correspondance in
                let receveur = correspondance.range(at: 1)
                return receveur.location == NSNotFound || !admis.contains(code.substring(with: receveur))
            }
            .map { code.substring(with: code.lineRange(for: $0.range)).trimmingCharacters(in: .newlines) }
    }

    static func receveurLu(_ receveur: String, dans source: String) throws -> Bool {
        try lecturesDeComponents(dans: source, admis: [receveur]).count
            < lecturesDeComponents(dans: source, admis: []).count
    }

    static func extensionsDeDuration(dans source: String) throws -> [String] {
        let code = codeLines(source).joined(separator: "\n") as NSString
        let motif = try NSRegularExpression(pattern: motifExtensionDuration)
        return motif
            .matches(in: code as String, range: NSRange(location: 0, length: code.length))
            .map { code.substring(with: code.lineRange(for: $0.range)).trimmingCharacters(in: .newlines) }
    }

    private static func code(_ chemin: String) throws -> String {
        let url = repositoryRoot.appendingPathComponent(chemin)
        return codeLines(try String(contentsOf: url, encoding: .utf8)).joined(separator: "\n")
    }

    private static func sourcesSwift(under racine: String) -> [(chemin: String, source: String)] {
        let base = repositoryRoot.standardizedFileURL.path
        let dossier = repositoryRoot.appendingPathComponent(racine)
        guard let enumerateur = FileManager.default.enumerator(at: dossier, includingPropertiesForKeys: nil) else {
            return []
        }
        return enumerateur
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
            .compactMap { url in
                guard let source = try? String(contentsOf: url, encoding: .utf8) else { return nil }
                return (String(url.standardizedFileURL.path.dropFirst(base.count + 1)), source)
            }
    }
}
