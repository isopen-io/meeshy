import Foundation

/// Ce que deux lecteurs JSON ne lisent pas pareil, et qu'un manifeste décodé ne laisse plus voir. Un tel manifeste ne donne aucun
/// objet (#26485) : un octet UTF-8 invalide, une marque d'ordre des octets en tête, une clé écrite deux fois dans un même objet
/// (échappements compris), plus de 64 niveaux, une virgule de trop, une moitié d'emoji isolée, un nombre hors de portée, un entier de média
/// qui ne s'écrit pas en chiffres seuls.
/// Ne juge pas la grammaire : `JSONDecoder` passe ensuite.
struct KernelManifestScan {
    static let maxLevels = 64

    private static let quote = UInt8(ascii: "\""), backslash = UInt8(ascii: "\\"), colon = UInt8(ascii: ":")
    private static let blanks: Set<UInt8> = [0x20, 0x09, 0x0A, 0x0D]
    private static let digits = UInt8(ascii: "0")...UInt8(ascii: "9")
    private static let fraction = Set(".eE".utf8)
    private static let mediaWholeNumbers = Set(["plainSize", "width", "height", "durationMs"].map { Array($0.utf8) })

    private let bytes: [UInt8]
    private let isMedia: Bool
    private var index = 0
    /// Les clés de chaque objet ouvert, en octets : `String` tiendrait « é » composé et décomposé pour une seule clé.
    private var open: [Set<[UInt8]>] = []
    private var lastKey: [UInt8] = []
    /// `JSONDecoder` passe une virgule finale, que le web et Android refusent.
    private var isAfterComma = false

    private init(_ json: Data, isMedia: Bool) {
        bytes = Array(json)
        self.isMedia = isMedia
    }

    static func readsAlike(_ json: Data, isMedia: Bool) -> Bool {
        guard !json.starts(with: [0xEF, 0xBB, 0xBF]), String(data: json, encoding: .utf8) != nil else { return false }
        var scan = Self(json, isMedia: isMedia)
        return scan.readsAlike()
    }

    private mutating func readsAlike() -> Bool {
        while index < bytes.count {
            let byte = bytes[index]
            defer { if !Self.blanks.contains(byte) { isAfterComma = byte == UInt8(ascii: ",") } }
            switch byte {
            case UInt8(ascii: "{"), UInt8(ascii: "["):
                open.append([])
                guard open.count <= Self.maxLevels else { return false }
                index += 1
            case UInt8(ascii: "}"), UInt8(ascii: "]"):
                guard !isAfterComma else { return false }
                _ = open.popLast()
                index += 1
            case Self.quote:
                guard readsText() else { return false }
            case UInt8(ascii: "-"), Self.digits:
                guard readsNumber() else { return false }
            default:
                // Un nul hors d'un texte ferait lire de l'UTF-16 à `JSONDecoder`.
                guard byte > 0x20 || Self.blanks.contains(byte) else { return false }
                index += 1
            }
        }
        return true
    }

    private mutating func readsText() -> Bool {
        let start = index
        index += 1
        var secondHalf: Int?
        while index < bytes.count, bytes[index] != Self.quote {
            guard bytes[index] == Self.backslash else { index += 1; continue }
            let unit = escapedUnit(at: index), isSecond = unit.map { (0xDC00...0xDFFF).contains($0) } ?? false
            guard isSecond == (secondHalf == index), secondHalf == nil || isSecond else { return false }
            index += unit == nil ? 2 : 6
            secondHalf = unit.map { (0xD800...0xDBFF).contains($0) } == true ? index : nil
        }
        guard index < bytes.count, secondHalf == nil else { return false }
        index += 1
        let end = index
        while index < bytes.count, Self.blanks.contains(bytes[index]) { index += 1 }
        guard index < bytes.count, bytes[index] == Self.colon else { return true }
        guard !open.isEmpty, let key = Self.key(bytes[start..<end]) else { return false }
        lastKey = key
        return open[open.count - 1].insert(key).inserted
    }

    /// L'unité UTF-16 écrite `\uXXXX` à cette place.
    private func escapedUnit(at start: Int) -> UInt32? {
        guard start + 6 <= bytes.count, bytes[start + 1] == UInt8(ascii: "u") else { return nil }
        return UInt32(String(decoding: bytes[start + 2..<start + 6], as: UTF8.self), radix: 16)
    }

    private static func key(_ literal: ArraySlice<UInt8>) -> [UInt8]? {
        guard literal.contains(backslash) else { return Array(literal.dropFirst().dropLast()) }
        return (try? JSONDecoder().decode(String.self, from: Data(literal))).map { Array($0.utf8) }
    }

    private mutating func readsNumber() -> Bool {
        let start = index
        while index < bytes.count, Self.digits.contains(bytes[index]) || "-+.eE".utf8.contains(bytes[index]) { index += 1 }
        let token = bytes[start..<index]
        guard let number = Double(String(decoding: token, as: UTF8.self)), number.isFinite, number != 0 || Self.isWrittenZero(token) else { return false }
        return !(isMedia && open.count == 1 && Self.mediaWholeNumbers.contains(lastKey) && token.contains(where: Self.fraction.contains))
    }

    private static func isWrittenZero(_ token: ArraySlice<UInt8>) -> Bool {
        !token.prefix { $0 != UInt8(ascii: "e") && $0 != UInt8(ascii: "E") }.contains { $0 != UInt8(ascii: "0") && digits.contains($0) }
    }
}
