import XCTest
@testable import MeeshyUI

/// Un bloc d'état sans sortie ne se dessine pas, et en DEBUG il fait tomber l'app (#22098) : la feuille Sources
/// rendait un vide plein écran sans action, et ajouter un fichier plantait. Cette garde lit chaque site de
/// `MeeshyStateBlock(` du SDK et de l'app, et demande à la recette UNIQUE s'il peut rester sans sortie.
final class MeeshyStateBlockExitGuardTests: XCTestCase {

    /// Les sites hérités, nommés un par un ; un site corrigé doit en sortir, un site nouveau n'y entre jamais.
    private let tolerated: Set<String> = [
        "UserProfileSheet+States:161",
        "ProfileInCommonSection:77",
    ]

    func test_aucunSiteDuDepot_nePeutRendreUnBlocSansSortie() throws {
        let packageRoot = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        let roots = [
            packageRoot.appendingPathComponent("Sources"),
            packageRoot.deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("apps/ios/Meeshy"),
        ].filter { FileManager.default.fileExists(atPath: $0.path) }
        let found = try roots.flatMap { root -> [String] in
            let enumerator = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
            return enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" }
                .flatMap { url -> [String] in
                    guard let text = try? String(contentsOf: url, encoding: .utf8) else { return [] }
                    return StateBlockExitScanner.offenders(in: text, name: url.deletingPathExtension().lastPathComponent)
                }
        }
        let offenders = Set(found)
        XCTAssertEqual(offenders.subtracting(tolerated).sorted(), [],
                       "Bloc d'état sans sortie (erreur sans « Réessayer » ou vide plein écran sans action)")
        XCTAssertEqual(tolerated.subtracting(offenders).sorted(), [],
                       "Site toléré corrigé ou déplacé : le retirer de la liste")
    }

    func test_contreTemoin_uneErreurSansPrimary_estRefusee() {
        let source = """
        struct V: View { var body: some View {
            MeeshyStateBlock(kind: .error, title: String(localized: "a", defaultValue: "Échec (\\(count))"))
        } }
        """
        XCTAssertEqual(StateBlockExitScanner.offenders(in: source, name: "V"), ["V:2"])
    }

    func test_lesPrimariesQuiPeuventManquer_sontRefuses() {
        let forms = [
            "primary: nil,",
            "primary: onRetry.map { r in MeeshyStateBlockAction(title: t) { r() } },",
            "primary: canRetry ? MeeshyStateBlockAction(title: t) { retry() } : nil,",
            "primary: canRetry ? nil : MeeshyStateBlockAction(title: t) { retry() },",
            "primary: retryAction ?? nil,",
        ]
        for form in forms {
            let source = "MeeshyStateBlock(kind: .error, title: t, \(form) art: .none)"
            XCTAssertEqual(StateBlockExitScanner.offenders(in: source, name: "F"), ["F:1"], form)
        }
    }

    /// Un genre calculé peut valoir `.error` : sans primary sûr, il est refusé — c'est le motif exact du crash.
    func test_unGenreCalcule_sansPrimarySur_estRefuse() {
        let sources = [
            "MeeshyStateBlock(kind: phase.kind, title: t)",
            "MeeshyStateBlock(kind: block.kind, title: t, primary: nil, size: block.size)",
            "MeeshyStateBlock(kind: offline ? .offline : .error, title: t)",
        ]
        for source in sources {
            XCTAssertEqual(StateBlockExitScanner.offenders(in: source, name: "K"), ["K:1"], source)
        }
    }

    /// Un primary passé par un nom n'est sûr que si sa déclaration, dans le même fichier, le dit non optionnel.
    func test_unPrimaryNomme_nestSurQueSiSaDeclarationEstNonOptionnelle() {
        let optional = """
        var retryAction: MeeshyStateBlockAction? { nil }
        var body: some View { MeeshyStateBlock(kind: .error, title: t, primary: retryAction) }
        """
        XCTAssertEqual(StateBlockExitScanner.offenders(in: optional, name: "O"), ["O:2"])
        let undeclared = "MeeshyStateBlock(kind: .error, title: t, primary: retryAction)"
        XCTAssertEqual(StateBlockExitScanner.offenders(in: undeclared, name: "U"), ["U:1"])
        let fallbackOptional = """
        var again: MeeshyStateBlockAction? { nil }
        var other: MeeshyStateBlockAction? { nil }
        var body: some View { MeeshyStateBlock(kind: .empty, title: t, primary: again ?? other) }
        """
        XCTAssertEqual(StateBlockExitScanner.offenders(in: fallbackOptional, name: "F"), ["F:3"])
    }

    func test_lesSitesAvecSortie_ouCompacts_sontAcceptes() {
        let sources = [
            "MeeshyStateBlock(kind: .error, title: t, primary: MeeshyStateBlockAction(title: r) { load() })",
            "MeeshyStateBlock(kind: .empty, title: t, primary: genre == .all ? nil : action, size: .compact)",
            "MeeshyStateBlock(kind: .denied, title: t, primary: nil, art: .none)",
            "let mine = MeeshyStateBlockAction(title: m) { share() }\nMeeshyStateBlock(kind: .empty, title: t, primary: again ?? mine, size: .regular) { Image(systemName: \"x\") }",
            "// MeeshyStateBlock(kind: .error, title: t)",
            "func action(_ exit: Exit) -> MeeshyStateBlockAction { a }\nMeeshyStateBlock(kind: block.kind, title: t, primary: action(block.primary), size: block.size)",
            "private var retry: MeeshyStateBlockAction { a }\nMeeshyStateBlock(kind: offline ? .offline : .error, title: t, primary: retry)",
            "MeeshyStateBlock(kind: failed ? .error : .empty, title: t, primary: ok ? MeeshyStateBlockAction(title: a) { x() } : MeeshyStateBlockAction(title: b) { y() })",
        ]
        for source in sources {
            XCTAssertEqual(StateBlockExitScanner.offenders(in: source, name: "S"), [], source)
        }
    }
}

/// Lit les appels `MeeshyStateBlock(…)` d'un source et rend ceux que la recette refuserait.
private enum StateBlockExitScanner {

    static func offenders(in text: String, name: String) -> [String] {
        let chars = Array(text)
        let token = Array("MeeshyStateBlock(")
        var result: [String] = []
        var index = 0
        var line = 1
        var lineStart = 0
        while index + token.count <= chars.count {
            if chars[index] == "\n" { line += 1; lineStart = index + 1 }
            if Array(chars[index..<index + token.count]) == token,
               index == 0 || !isIdentifier(chars[index - 1]),
               !String(chars[lineStart..<index]).contains("//"),
               let arguments = arguments(chars, openAt: index + token.count - 1),
               refused(arguments, in: text) {
                result.append("\(name):\(line)")
            }
            index += 1
        }
        return result
    }

    private static func isIdentifier(_ c: Character) -> Bool { c.isLetter || c.isNumber || c == "_" || c == "." }

    /// Les arguments de premier niveau, parenthèses, crochets, accolades et chaînes (interpolations comprises) équilibrés.
    private static func arguments(_ chars: [Character], openAt open: Int) -> [String]? {
        var frames: [Int] = [0]
        var inString = false
        var current = ""
        var parts: [String] = []
        var i = open + 1
        while i < chars.count {
            let c = chars[i]
            if inString {
                if c == "\\", i + 1 < chars.count, chars[i + 1] == "(" {
                    frames.append(1); inString = false; current.append("\\("); i += 2; continue
                }
                if c == "\\" { current.append(c); if i + 1 < chars.count { current.append(chars[i + 1]) }; i += 2; continue }
                if c == "\"" { inString = false }
                current.append(c); i += 1; continue
            }
            switch c {
            case "\"": inString = true
            case "(", "[", "{": frames[frames.count - 1] += 1
            case ")", "]", "}":
                if frames.count == 1 && frames[0] == 0 {
                    parts.append(current)
                    return parts.map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }
                }
                frames[frames.count - 1] -= 1
                if frames.count > 1 && frames[frames.count - 1] == 0 { frames.removeLast(); inString = true }
            case "," where frames.count == 1 && frames[0] == 0:
                parts.append(current); current = ""; i += 1; continue
            default: break
            }
            current.append(c)
            i += 1
        }
        return nil
    }

    private static func value(of label: String, in arguments: [String]) -> String? {
        arguments.first { $0.hasPrefix(label + ":") }
            .map { String($0.dropFirst(label.count + 1)).trimmingCharacters(in: .whitespacesAndNewlines) }
    }

    private static func cases<T: RawRepresentable>(_ all: [T], in expression: String) -> [T] where T.RawValue == String {
        all.filter { expression.range(of: "\\.\($0.rawValue)\\b", options: .regularExpression) != nil }
    }

    /// Un primary « sûr » : présent, et dont aucune forme ne peut rendre nil. Un nom n'est sûr que si sa déclaration,
    /// dans le même fichier, le dit non optionnel ; un nom inconnu ne l'est pas.
    private static func surelyHasPrimary(_ expression: String?, in text: String) -> Bool {
        guard let expression = expression?.trimmingCharacters(in: .whitespacesAndNewlines), !expression.isEmpty else { return false }
        let mayBeNil = [
            "^nil$",
            "\\.map\\s*\\{",
            "\\?\\s*nil\\s*:",
            "\\?[^?]*:\\s*nil\\s*$",
            "\\?\\?\\s*nil\\b",
        ]
        if mayBeNil.contains(where: { expression.range(of: $0, options: .regularExpression) != nil }) { return false }
        if expression.hasPrefix("MeeshyStateBlockAction(") { return true }
        if let ternary = firstMatch("^[^?]*?\\s\\?\\s(.+?)\\s:\\s(.+)$", in: expression), ternary.count == 2 {
            return ternary.allSatisfy { surelyHasPrimary($0, in: text) }
        }
        if let fallback = firstMatch("^.+?\\?\\?\\s*(.+)$", in: expression), let last = fallback.first {
            return surelyHasPrimary(last, in: text)
        }
        guard let name = firstMatch("^([A-Za-z_][A-Za-z0-9_]*)(\\(.*\\))?$", in: expression)?.first else { return false }
        let declarations = [
            "\\b(let|var)\\s+\(name)\\s*:\\s*MeeshyStateBlockAction\\b(?!\\s*[?!])",
            "\\blet\\s+\(name)\\s*=\\s*MeeshyStateBlockAction\\(",
            "\\bfunc\\s+\(name)\\s*\\([^)]*\\)\\s*->\\s*MeeshyStateBlockAction\\b(?!\\s*[?!])",
        ]
        return declarations.contains { text.range(of: $0, options: .regularExpression) != nil }
    }

    /// Les groupes capturés de la première correspondance, ou nil.
    private static func firstMatch(_ pattern: String, in string: String) -> [String]? {
        guard let regex = try? NSRegularExpression(pattern: pattern, options: [.dotMatchesLineSeparators]),
              let match = regex.firstMatch(in: string, range: NSRange(string.startIndex..., in: string)) else { return nil }
        return (1..<match.numberOfRanges).compactMap { Range(match.range(at: $0), in: string).map { String(string[$0]) } }
    }

    /// Un genre littéral se lit ; un genre calculé (`phase.kind`) peut valoir chacun des genres.
    private static func refused(_ arguments: [String], in text: String) -> Bool {
        guard let kindExpression = value(of: "kind", in: arguments) else { return false }
        let named = cases(MeeshyStateBlockKind.allCases, in: kindExpression)
        let kinds = named.isEmpty ? MeeshyStateBlockKind.allCases : named
        let sizes: [MeeshyStateBlockSize] = {
            guard let sizeExpression = value(of: "size", in: arguments) else { return [.regular] }
            let named = [(MeeshyStateBlockSize.regular, "regular"), (.compact, "compact")]
                .filter { sizeExpression.range(of: "\\.\($0.1)\\b", options: .regularExpression) != nil }
                .map(\.0)
            return named.isEmpty ? [.regular, .compact] : named
        }()
        let hasPrimary = surelyHasPrimary(value(of: "primary", in: arguments), in: text)
        return kinds.contains { kind in
            sizes.contains { size in
                MeeshyStateBlockRecipe.resolve(
                    kind: kind, size: size, hasPrimary: hasPrimary, hasSecondary: false, hasMessage: false,
                    isPending: false, isOverContent: false, isDark: false, reduceTransparency: false) == nil
            }
        }
    }
}
