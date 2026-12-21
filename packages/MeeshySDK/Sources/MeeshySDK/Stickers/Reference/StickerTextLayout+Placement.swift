import Foundation

extension StickerTextLayout {

    /// La plus GRANDE taille à laquelle le texte tient dans la zone — sur ses lignes, en largeur et en
    /// hauteur —, en mots entiers s'il le peut à une taille ou une autre ; jamais coupé dans une grappe.
    /// `nil` : il ne tient pas même à la taille minimale.
    public static func fit(_ text: String, in zone: some StickerTextFrame) -> StickerTextLayout? {
        guard let placed = StickerTextPlacement(zone: zone).place(Array(text.unicodeScalars)) else { return nil }
        return StickerTextLayout(fontSize: placed.fontSize, lines: placed.lines, truncated: false,
                                 direction: StickerTextMetrics.direction(of: text))
    }

    /// La mise en page que le RENDU applique : celle de `fit`, et si le texte ne tient pas, le plus long
    /// début qui tienne, grappe par grappe, suivi de « … », à la plus grande taille où il tient. Elle garde le
    /// sens du texte entier.
    public static func layout(_ text: String, in zone: some StickerTextFrame) -> StickerTextLayout {
        let direction = StickerTextMetrics.direction(of: text)
        let placement = StickerTextPlacement(zone: zone)
        if let placed = placement.place(Array(text.unicodeScalars)) {
            return StickerTextLayout(fontSize: placed.fontSize, lines: placed.lines, truncated: false, direction: direction)
        }
        let glyphs = StickerTextPlacement.trimmed(Array(text.unicodeScalars))
        let ellipsis = Array(StickerTextMetrics.ellipsis.unicodeScalars)
        for end in StickerTextMetrics.clusterStarts(glyphs).dropFirst().reversed() {
            let head = StickerTextPlacement.trimmedEnd(Array(glyphs[..<end]))
            if let placed = placement.place(head + ellipsis) {
                return StickerTextLayout(fontSize: placed.fontSize, lines: placed.lines, truncated: true, direction: direction)
            }
        }
        return StickerTextLayout(fontSize: zone.minFontSize, lines: [], truncated: true, direction: direction)
    }
}

/// La pose d'un texte à toutes les tailles d'une zone, en deux tours : les mots entiers d'abord, puis les
/// mots coupés entre leurs grappes. Chaque mot est mesuré une fois ; une ligne rallongée n'additionne que
/// les chasses du mot ajouté, dans l'ordre même d'une largeur (somme de gauche à droite, puis taille, puis
/// poids), en double précision.
struct StickerTextPlacement {

    /// Des glyphes, leurs chasses et leur somme depuis zéro.
    struct Run {
        let glyphs: [Unicode.Scalar]
        let advances: [Double]
        let sum: Double

        init(_ glyphs: [Unicode.Scalar], font: String?) {
            self.init(glyphs, advances: glyphs.map { StickerTextMetrics.advance(of: $0, in: font) })
        }

        init(_ glyphs: [Unicode.Scalar], advances: [Double]) {
            self.glyphs = glyphs
            self.advances = advances
            self.sum = advances.reduce(0, +)
        }

        func slice(_ start: Int, _ end: Int) -> Run {
            Run(Array(glyphs[start..<end]), advances: Array(advances[start..<end]))
        }
    }

    /// Un mot, et où commencent ses unités : ses segments au tour des mots entiers, ses grappes à celui des mots coupés.
    struct Word {
        let run: Run
        let segments: [Int]
        let clusters: [Int]

        init(_ glyphs: [Unicode.Scalar], font: String?) {
            run = Run(glyphs, font: font)
            clusters = StickerTextMetrics.clusterStarts(glyphs)
            segments = StickerTextMetrics.segmentStarts(glyphs, clusters: clusters)
        }
    }

    private struct Line {
        var glyphs: [Unicode.Scalar]
        var sum: Double
    }

    /// Une taille essayée : les lignes qu'elle offre, et ce qui tient sur une ligne — une somme de chasses
    /// multipliée par la taille, PUIS par le facteur du poids (1 dans une police de zone connue).
    private struct Size {
        let fontSize: Int
        let room: Double
        let factor: Double
        let width: Double

        func fits(_ sum: Double) -> Bool { sum * Double(fontSize) * factor <= width }
    }

    /// La marge relative d'une borne : elle couvre de très loin les arrondis d'une somme de chasses.
    private static let roundingSlack = 1 + 1e-6

    let zone: any StickerTextFrame

    init(zone: some StickerTextFrame) {
        self.zone = zone
    }

    func place(_ text: [Unicode.Scalar]) -> (fontSize: Int, lines: [String])? {
        let words = Self.trimmed(text).split(whereSeparator: StickerTextMetrics.isSpace).map { Word(Array($0), font: zone.font) }
        let sizes = candidateSizes(for: words)
        let unitRounds: [KeyPath<Word, [Int]>] = words.allSatisfy { $0.segments.count == $0.clusters.count }
            ? [\.segments] : [\.segments, \.clusters]
        for units in unitRounds {
            for size in sizes {
                if let lines = wrap(words, units: units, at: size) { return (size.fontSize, lines) }
            }
        }
        return nil
    }

    /// Les tailles, de la plus grande à la plus petite, moins celles où le texte ne peut pas tenir : aucune
    /// ligne, son plus large glyphe qui déborde seul, ou ses mots bout à bout plus longs que toutes ses lignes.
    private func candidateSizes(for words: [Word]) -> [Size] {
        guard zone.maxFontSize >= zone.minFontSize else { return [] }
        let widest = words.reduce(0.0) { widest, word in word.run.advances.reduce(widest, max) }
        let total = words.reduce(0.0) { $0 + $1.run.sum }
        let width = Double(zone.box.width)
        let factor = StickerTextMetrics.widthFactor(weight: zone.weight, font: zone.font)
        return stride(from: zone.maxFontSize, through: zone.minFontSize, by: -1).compactMap { fontSize in
            let size = Size(fontSize: fontSize, room: room(at: fontSize), factor: factor, width: width)
            let tooLong = total * Double(fontSize) * factor > size.room * width * Self.roundingSlack
            let hopeless = size.room < 1 || (!words.isEmpty && fontSize >= 0 && (!size.fits(widest) || tooLong))
            return hopeless ? nil : size
        }
    }

    /// `min(maxLines, floor(hauteur / (taille × 1,2)))`, en double et dans cet ordre ; `NaN` comme en JavaScript.
    private func room(at fontSize: Int) -> Double {
        let lines = (Double(zone.box.height) / (Double(fontSize) * StickerTextMetrics.lineHeight)).rounded(.down)
        let allowed = Double(zone.maxLines)
        if lines.isNaN || allowed.isNaN { return .nan }
        return Swift.min(allowed, lines)
    }

    /// Les lignes d'un texte à une taille : un mot qui ne tient pas seul se coupe entre ses unités, et chaque
    /// mot ou morceau rejoint la ligne en cours s'il y tient. `nil` s'il faut plus de lignes que la taille
    /// n'en offre ou qu'une ligne déborde ; le compte s'arrête dès la ligne de trop.
    private func wrap(_ words: [Word], units: KeyPath<Word, [Int]>, at size: Size) -> [String]? {
        var lines: [Line] = []
        let space = StickerTextMetrics.advance(of: " ", in: zone.font)
        for word in words {
            let pieces = size.fits(word.run.sum) ? [word.run] : split(word.run, at: word[keyPath: units], size: size)
            for piece in pieces {
                if let last = lines.last, case let sum = piece.advances.reduce(last.sum + space, +),
                   size.fits(sum) {
                    lines[lines.count - 1] = Line(glyphs: last.glyphs + [" "] + piece.glyphs, sum: sum)
                } else {
                    lines.append(Line(glyphs: piece.glyphs, sum: piece.sum))
                }
                if Double(lines.count) > size.room { return nil }
            }
        }
        guard Double(lines.count) <= size.room, lines.allSatisfy({ size.fits($0.sum) }) else { return nil }
        return lines.map { StickerTextMetrics.text($0.glyphs) }
    }

    /// Coupe un mot trop long pour la ligne entre deux de ses unités : chaque morceau est la plus longue
    /// suite d'unités qui tienne seule, une unité trop large reste seule.
    private func split(_ word: Run, at units: [Int], size: Size) -> [Run] {
        var starts: [Int] = []
        var sum = 0.0
        for (index, start) in units.enumerated() {
            let end = index + 1 < units.count ? units[index + 1] : word.advances.count
            let advances = word.advances[start..<end]
            let longer = advances.reduce(sum, +)
            if !starts.isEmpty, size.fits(longer) {
                sum = longer
                continue
            }
            starts.append(start)
            sum = advances.reduce(0, +)
        }
        return starts.indices.map { index in
            word.slice(starts[index], index + 1 < starts.count ? starts[index + 1] : word.glyphs.count)
        }
    }

    /// `String.prototype.trim` : les espaces de JavaScript, aux deux bords.
    static func trimmed(_ glyphs: [Unicode.Scalar]) -> [Unicode.Scalar] {
        guard let first = glyphs.firstIndex(where: { !StickerTextMetrics.isSpace($0) }),
              let last = glyphs.lastIndex(where: { !StickerTextMetrics.isSpace($0) }) else { return [] }
        return Array(glyphs[first...last])
    }

    /// `String.prototype.trimEnd`.
    static func trimmedEnd(_ glyphs: [Unicode.Scalar]) -> [Unicode.Scalar] {
        guard let last = glyphs.lastIndex(where: { !StickerTextMetrics.isSpace($0) }) else { return [] }
        return Array(glyphs[...last])
    }
}
