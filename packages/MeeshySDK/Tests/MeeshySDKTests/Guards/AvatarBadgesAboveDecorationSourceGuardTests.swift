import Foundation
import XCTest

/// **LES BADGES D'UN AVATAR SE PEIGNENT AU-DESSUS DE TOUT CE QUI L'ENTOURE (#25388).** `MeeshyAvatar` pose son point de
/// présence, son humeur et sa pastille de cercle au-dessus du visage et de sa décoration — mais un HÔTE peut encore les
/// défaire en enchaînant sur l'avatar :
///
///  - un rognage (`.clipShape`, `.clip`, `.mask`, `.cornerRadius`) qui coupe ce qui déborde de l'empreinte — le point
///    est centré SUR le cercle de l'empreinte, l'humeur et la pastille de cercle en débordent ;
///  - un contour posé en `.overlay` (`stroke`, `strokeBorder`, `border`) qui se peint APRÈS l'avatar, donc PAR-DESSUS
///    ses badges.
///
/// Le remède est `.avatarCutout(_:width:)` : un aplat peint DERRIÈRE l'avatar. Cette garde lit les chaînes de
/// modificateurs posées directement sur `MeeshyAvatar(…)` et sur `LivePresence { MeeshyAvatar(…) }`, dans
/// `packages/MeeshySDK/Sources/MeeshyUI` et `apps/ios/Meeshy`. Elle exige aussi qu'un `MeeshyAvatarGroup` dont les
/// cellules sont des `MeeshyAvatar` ne les rogne pas (`clipsCells: false`). Jumelle de
/// `AvatarBadgesAboveDecorationSourceGuardTest` (`apps/android/core/model`).
final class AvatarBadgesAboveDecorationSourceGuardTests: XCTestCase {

    // MARK: - L'arbre

    func test_leBalayageVoitLesAvatarsDeLArbre() {
        let calls = Self.production.flatMap { AvatarChainScanner.chains(in: $0.code) }
        XCTAssertGreaterThan(calls.count, 100, "la garde ne voit plus les avatars posés par l'app et le SDK")
    }

    func test_aucunHote_neRogneNiNeCerneUnAvatarParDessusSesBadges() {
        let faults = Self.production.flatMap { source in
            AvatarChainScanner.faults(in: source.code).map { "\(source.path) : \($0)" }
        }
        XCTAssertEqual(faults, [], "un avatar rogné ou cerné par-dessus ses badges : poser `.avatarCutout(_:width:)`")
    }

    func test_unGroupeDAvatars_neRognePasSesCellulesAvatar() {
        let faults = Self.production
            .filter { $0.code.contains("MeeshyAvatarGroup(") && $0.code.contains("MeeshyAvatar(") }
            .filter { !$0.code.contains("clipsCells: false") }
            .map(\.path)
        XCTAssertEqual(faults, [], "un MeeshyAvatarGroup de MeeshyAvatar se pose avec `clipsCells: false`")
    }

    // MARK: - La garde peut tomber

    func test_leDetecteur_tombeSurUnRognageEtUnContourParDessus() {
        let clipped = """
        MeeshyAvatar(name: name, context: .userListItem, presenceState: state)
            .frame(width: 36, height: 36)
            .clipShape(Circle())
        """
        let stroked = """
        LivePresence { MeeshyAvatar(
            name: name, context: .postReaction, presenceState: state
        ) }
            .overlay(
                Circle()
                    .stroke(theme.backgroundPrimary, lineWidth: 2)
            )
            .zIndex(1)
        """
        XCTAssertEqual(AvatarChainScanner.faults(in: clipped).count, 1)
        XCTAssertEqual(AvatarChainScanner.faults(in: stroked).count, 1)
    }

    func test_leDetecteur_laissePasserUneDecoupeDerriereEtUnBadgePoseEnOverlay() {
        let cutout = """
        MeeshyAvatar(name: name, context: .custom(62), avatarURL: url)
            .avatarCutout(theme.backgroundPrimary, width: 2)
            .overlay(alignment: .bottomTrailing) { Image(systemName: "pencil") }
            .offset(y: -bite)
        """
        let nested = """
        MeeshyAvatar(name: name, context: .custom(f(size: 2)), avatarURL: url)
        Circle().stroke(Color.red, lineWidth: 1)
        """
        let rimmedBadge = """
        MeeshyAvatar(name: name, context: .conversationList, presenceState: state)
            .overlay(alignment: .bottomTrailing) {
                Image(systemName: glyph)
                    .background(Circle().fill(tint))
                    .overlay(Circle().stroke(theme.backgroundPrimary, lineWidth: 2.5))
            }
        """
        XCTAssertEqual(AvatarChainScanner.faults(in: cutout), [])
        XCTAssertEqual(AvatarChainScanner.faults(in: rimmedBadge), [])
        XCTAssertEqual(AvatarChainScanner.faults(in: nested), [])
    }

    // MARK: - Les sources

    private static let scannedTrees = ["packages/MeeshySDK/Sources/MeeshyUI", "apps/ios/Meeshy"]

    private static let production: [(path: String, code: String)] = loadProduction()

    private static func loadProduction() -> [(path: String, code: String)] {
        scannedTrees.flatMap { tree -> [(path: String, code: String)] in
            let root = repoRoot.appendingPathComponent(tree)
            guard let enumerator = FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil) else {
                return []
            }
            return enumerator.compactMap { $0 as? URL }
                .filter { $0.pathExtension == "swift" }
                .compactMap { url -> (path: String, code: String)? in
                    guard let text = try? String(contentsOf: url, encoding: .utf8) else { return nil }
                    let path = tree + (url.path.components(separatedBy: tree).last ?? "")
                    return (path, AvatarChainScanner.strippingLineComments(text))
                }
        }
    }

    private static var repoRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // .../Tests/MeeshySDKTests/Guards
            .deletingLastPathComponent()   // .../Tests/MeeshySDKTests
            .deletingLastPathComponent()   // .../Tests
            .deletingLastPathComponent()   // .../MeeshySDK
            .deletingLastPathComponent()   // .../packages
            .deletingLastPathComponent()   // racine du dépôt
    }
}

// MARK: - La lecture d'une chaîne de modificateurs

private enum AvatarChainScanner {
    /// Ce qui rogne l'avatar, quel qu'en soit l'argument.
    private static let clipping: Set<String> = ["clipShape", "clip", "mask", "cornerRadius", "border"]

    /// Un contour posé PAR-DESSUS : un `.overlay` dont le contenu est une forme cernée. Le liseré d'un badge posé en
    /// overlay (une image, puis son propre `.stroke`) n'en est pas un : sa forme n'est pas le premier mot du contenu.
    private static let strokedShapeOverlay = #"^[({]\s*(alignment:\s*\.\w+\s*\)\s*\{\s*)?(Circle|RoundedRectangle|Capsule|Ellipse|Rectangle)\b[\s\S]*(stroke|Stroke|border)"#

    private static func isFault(_ modifier: Modifier) -> Bool {
        if clipping.contains(modifier.name) { return true }
        guard modifier.name == "overlay" else { return false }
        return modifier.argument.range(of: strokedShapeOverlay, options: .regularExpression) != nil
    }

    static func strippingLineComments(_ text: String) -> String {
        text.components(separatedBy: "\n").map { line in
            guard let range = line.range(of: #"(^|[ \t])//.*$"#, options: .regularExpression) else { return line }
            return String(line[..<range.lowerBound])
        }.joined(separator: "\n")
    }

    static func faults(in code: String) -> [String] {
        chains(in: code).flatMap { chain in
            chain.filter(isFault).map { ".\($0.name)(…) sur l'avatar de la ligne \(lineNumber(of: $0.offset, in: code))" }
        }
    }

    /// Les modificateurs enchaînés sur chaque `MeeshyAvatar(…)` et chaque `LivePresence { MeeshyAvatar(…) }`.
    static func chains(in code: String) -> [[Modifier]] {
        let chars = Array(code)
        return starts(in: code).map { modifiers(after: $0, in: chars) }
    }

    struct Modifier {
        let name: String
        let argument: String
        let offset: Int
    }

    /// L'indice qui suit la fin de chaque appel : la parenthèse fermante de `MeeshyAvatar(`, ou l'accolade fermante
    /// de `LivePresence {` qui l'enveloppe.
    private static func starts(in code: String) -> [Int] {
        let chars = Array(code)
        let pattern = #"LivePresence\s*\{(?=\s*MeeshyAvatar\()|(?<![\w.])MeeshyAvatar\("#
        guard let regex = try? NSRegularExpression(pattern: pattern) else { return [] }
        let ns = code as NSString
        var wrapped: [NSRange] = []
        return regex.matches(in: code, range: NSRange(location: 0, length: ns.length)).compactMap { match in
            if wrapped.contains(where: { NSLocationInRange(match.range.location, $0) }) { return nil }
            let open = characterIndex(ofUTF16: match.range.location + match.range.length - 1, in: code)
            guard let close = matchingClose(from: open, in: chars) else { return nil }
            if ns.substring(with: match.range).hasPrefix("LivePresence") {
                wrapped.append(NSRange(location: match.range.location, length: utf16Offset(of: close, in: chars) - match.range.location))
            }
            return close + 1
        }
    }

    private static func modifiers(after start: Int, in chars: [Character]) -> [Modifier] {
        var result: [Modifier] = []
        var index = start
        while true {
            var cursor = index
            while cursor < chars.count, chars[cursor].isWhitespace { cursor += 1 }
            guard cursor < chars.count, chars[cursor] == "." else { return result }
            var nameEnd = cursor + 1
            while nameEnd < chars.count, chars[nameEnd].isLetter || chars[nameEnd].isNumber || chars[nameEnd] == "_" {
                nameEnd += 1
            }
            let name = String(chars[(cursor + 1)..<nameEnd])
            guard !name.isEmpty else { return result }
            var end = nameEnd
            var argument = ""
            while end < chars.count, chars[end] == " " { end += 1 }
            while end < chars.count, chars[end] == "(" || chars[end] == "{" {
                guard let close = matchingClose(from: end, in: chars) else { return result }
                argument += String(chars[end...close])
                end = close + 1
                while end < chars.count, chars[end] == " " { end += 1 }
            }
            result.append(Modifier(name: name, argument: argument, offset: cursor))
            index = end
        }
    }

    private static func matchingClose(from open: Int, in chars: [Character]) -> Int? {
        var depth = 0
        var index = open
        var inString = false
        while index < chars.count {
            let char = chars[index]
            if char == "\"" && (index == 0 || chars[index - 1] != "\\") { inString.toggle() }
            if !inString {
                if "([{".contains(char) { depth += 1 }
                if ")]}".contains(char) {
                    depth -= 1
                    if depth == 0 { return index }
                }
            }
            index += 1
        }
        return nil
    }

    private static func characterIndex(ofUTF16 offset: Int, in code: String) -> Int {
        let utf16 = code.utf16
        let target = utf16.index(utf16.startIndex, offsetBy: offset)
        return code.distance(from: code.startIndex, to: target)
    }

    private static func utf16Offset(of characterIndex: Int, in chars: [Character]) -> Int {
        String(chars[..<characterIndex]).utf16.count
    }

    private static func lineNumber(of offset: Int, in code: String) -> Int {
        code.prefix(offset).filter { $0 == "\n" }.count + 1
    }
}
