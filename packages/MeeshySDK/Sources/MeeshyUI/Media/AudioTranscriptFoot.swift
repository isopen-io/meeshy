import SwiftUI
import MeeshySDK

/// Le choix de langue qu'un hôte offre sur un vocal (#26780) : la langue parlée, et le geste qui en fait entendre une.
/// Sans lui, le lecteur ne montre aucun drapeau.
public struct AudioLanguageChoice {
    public let origin: String?
    public let select: (String) -> Void

    public init(origin: String?, select: @escaping (String) -> Void) {
        self.origin = origin
        self.select = select
    }
}

/// **Le pied d'une transcription** (#26780) : à gauche le drapeau de chaque langue du vocal, à l'angle droit le dépliant
/// d'une transcription longue. Dessinés bas, ils se touchent sur 44 pt : le surplus déborde sans pousser la rangée.
struct AudioTranscriptFoot: View {

    struct Unfolding {
        let isExpanded: Bool
        let toggle: () -> Void
    }

    private static let rowHeight: CGFloat = 32
    private static let overflow = MeeshyTapTarget.inset(forVisualSide: rowHeight)
    private static let flagSize: CGFloat = 20
    private static let unfoldHeight: CGFloat = 28

    let languages: [String]
    let activeLanguage: String?
    let unfolding: Unfolding?
    let accent: Color
    let isDark: Bool
    let onSelect: (String) -> Void

    var body: some View {
        HStack(alignment: .bottom, spacing: MeeshySpacing.sm) {
            if languages.isEmpty {
                Spacer(minLength: 0)
            } else {
                flags
            }
            if let unfolding {
                unfoldButton(unfolding)
            }
        }
    }

    /// Le premier drapeau s'aligne sur le texte : sa cible, plus large que lui, déborde de la marge.
    private var flags: some View {
        FlowLayout(itemSpacing: 0, lineSpacing: 2 * Self.overflow) {
            ForEach(languages, id: \.self) { code in
                flag(code)
            }
        }
        .padding(.leading, -(MeeshyControlSize.tapTarget - Self.flagSize) / 2)
        .accessibilityElement(children: .contain)
        .accessibilityLabel(Text(String(localized: "media.audio.languages", defaultValue: "Langue de l'audio", bundle: .module)))
    }

    private func flag(_ code: String) -> some View {
        let isActive = Self.isActive(code, heard: activeLanguage)
        let face = LanguageDisplay.flag(for: code)
        return Button {
            guard !isActive else { return }
            onSelect(code)
        } label: {
            VStack(spacing: MeeshySpacing.xxs) {
                Text(verbatim: face)
                    .font(MeeshyFont.relative(Self.isWritten(face) ? MeeshyFont.smallSize : Self.flagSize, weight: .semibold))
                    .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                    .fixedSize()
                Capsule()
                    .fill(accent)
                    .frame(width: Self.flagSize, height: 2)
                    .opacity(isActive ? 1 : 0)
            }
            .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: MeeshyControlSize.tapTarget)
            .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.vertical, -Self.overflow)
        .accessibilityLabel(Text(MeeshyTranslationMarkWords.listen(in: MeeshyUser.normalizeLanguageForDedup(code))))
        .accessibilityAddTraits(isActive ? .isSelected : [])
    }

    private func unfoldButton(_ unfolding: Unfolding) -> some View {
        Button(action: unfolding.toggle) {
            Image(systemName: unfolding.isExpanded ? "chevron.up" : "chevron.down")
                .font(MeeshyFont.relative(MeeshyIconSize.xs, weight: .bold))
                .foregroundStyle(MeeshyColors.textPrimary(isDark: isDark))
                .frame(minWidth: MeeshyControlSize.tapTarget, minHeight: Self.unfoldHeight)
                .background(Capsule().fill(accent.opacity(0.18)))
                .frame(minHeight: MeeshyControlSize.tapTarget)
                .contentShape(Rectangle())
        }
        .buttonStyle(.plain)
        .padding(.vertical, -Self.overflow)
        .accessibilityLabel(unfolding.isExpanded
            ? String(localized: "audio.transcript.hide.a11y", bundle: .module)
            : String(localized: "audio.transcript.show.a11y", bundle: .module))
    }

    nonisolated static func isActive(_ code: String, heard: String?) -> Bool {
        heard.map { MeeshyUser.isSameLanguage($0, code) } ?? false
    }

    /// Une langue sans drapeau connu se montre par son code court.
    nonisolated static func isWritten(_ face: String) -> Bool {
        face.unicodeScalars.allSatisfy(\.isASCII)
    }
}
