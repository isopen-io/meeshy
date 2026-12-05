import SwiftUI

/// **Un texte contouré** (#21526) : des chiffres à chasse fixe, un trait autour
/// des glyphes, lisibles par-dessus une forme d'onde, un anneau ou un spectre,
/// que les barres dessous soient claires ou sombres. La géométrie et les encres
/// viennent d'`AudioOutlineRule` ; ni ombre ni flou. Une valeur : il ne se
/// redessine qu'au changement de son texte.
public struct AudioOutlinedText: View, Equatable {
    private let text: String
    private let size: CGFloat
    private let weight: Font.Weight
    private let isDark: Bool

    public init(text: String, size: CGFloat, weight: Font.Weight = .bold, isDark: Bool) {
        self.text = text
        self.size = size
        self.weight = weight
        self.isDark = isDark
    }

    public var body: some View {
        ZStack {
            ForEach(Array(AudioOutlineRule.offsets(width: AudioOutlineRule.width).enumerated()), id: \.offset) { _, offset in
                glyphs
                    .foregroundStyle(AudioOutlineRule.outline(isDark: isDark))
                    .offset(x: offset.x, y: offset.y)
                    .accessibilityHidden(true)
            }
            glyphs
                .foregroundStyle(AudioOutlineRule.ink(isDark: isDark))
        }
        .contentTransition(.numericText())
    }

    private var glyphs: some View {
        Text(verbatim: text)
            .font(MeeshyFont.relative(size, weight: weight, design: .monospaced))
            .monospacedDigit()
            .lineLimit(1)
            .fixedSize()
    }
}
