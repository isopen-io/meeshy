import Foundation

/// **LA LIGNE « TRANSFÉRÉ PAR @PSEUDO · DATE »** (#26305) — facultative, au pied
/// de la carte, dans sa marge basse : elle ne déplace rien, et le filigrane
/// garde sa signature.
public struct MessageCardForwarder {
    let input: MessageCardInput
    let measure: MessageCardMeasure

    static let font = MessageCardFont(face: .system(500), size: 26)
    /// La place gardée à l'horloge d'un son posé en fond, qui se lit à la même hauteur.
    static let clockRoom: Double = 240

    /// « @pseudo », sans doubler l'arobase et isolé du sens de la phrase ; `nil` sans pseudo.
    public static func mention(_ handle: String?) -> String? {
        MessageCardText.nonBlank(handle.map { String($0.drop(while: { $0 == "@" })) }).map { "\u{2068}@\($0)\u{2069}" }
    }

    func signed(_ layout: MessageCardLayout) -> MessageCardLayout {
        guard let line = MessageCardText.nonBlank(input.forwardedBy) else { return layout }
        let canvas = MessageCardCanvas.of(input.disposition.aspect, verticalHeader: false)
        let clock = clock(in: layout, below: layout.height - canvas.padY)
        let room = layout.width - 2 * canvas.padX - (clock == nil ? 0 : Self.clockRoom)
        let text = measure(line, Self.font) <= room ? line : cut(line, to: room)
        let align: MessageCardAlignment = clock.map { $0 == .right ? .left : .right } ?? .center
        let x = align == .center ? layout.width / 2 : align == .left ? canvas.padX : layout.width - canvas.padX
        let y = layout.height - (canvas.padY + MessageCardDecorator.borderInset) / 2 + Self.font.size * 0.36
        var signed = layout
        signed.ops.append(.text(MessageCardTextOp(text: text, x: x, y: y, font: Self.font, color: input.template.palette.palette.quoteInk,
                                                  align: align, direction: MessageCardText.direction(of: line), pinned: true)))
        return signed
    }

    private func cut(_ line: String, to room: Double) -> String {
        MessageCardText.truncate([line, ""], count: 1, maxWidth: room, font: Self.font, measure: measure)[0]
    }

    /// Le bord où l'horloge d'un son posé en fond se lit, dans la marge basse.
    private func clock(in layout: MessageCardLayout, below top: Double) -> MessageCardAlignment? {
        layout.backdrop.lazy.compactMap { op -> MessageCardAlignment? in
            guard case let .text(text) = op, text.y > top, text.align != .center else { return nil }
            return text.align
        }.first
    }
}
