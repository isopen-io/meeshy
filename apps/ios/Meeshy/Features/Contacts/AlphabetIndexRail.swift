import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Le rail alphabétique (vue Amis v2, C1–C5, #22468)

/// Le rail A…Z puis « # », posé à droite d'une liste qui défile, visible pendant le défilement. Une lettre sans entrée
/// est plus pâle mais se touche : elle mène à la suivante qui en a (`AlphabetIndex.target`). Glisser le doigt suit les
/// lettres : une grosse bulle ronde dit la lettre où la liste se trouve, une haptique légère marque chaque changement.
///
/// VoiceOver n'y voit qu'UN élément ajustable, « Index alphabétique » : monter ou descendre passe à la lettre remplie
/// voisine, et la lettre se dit. La cible tactile fait 44 pt de large. Comme l'index du système, le rail garde sa taille
/// aux grandes tailles de texte (ses 27 lettres doivent tenir dans la hauteur de la liste) ; la bulle agrandit la lettre
/// sous le doigt.
struct AlphabetIndexRail: View {
    /// Les lettres qui ont des entrées, dans l'ordre du rail.
    let filled: [String]
    let identifier: String
    /// Reçoit la lettre où mener la liste : toujours une lettre qui a des entrées.
    let onSelect: (String) -> Void

    @Environment(\.colorScheme) private var colorScheme
    /// La lettre sous le doigt, le temps du glisser : la bulle se pose à sa hauteur.
    @State private var touched: String?
    /// La lettre où la liste a été menée en dernier : celle que la bulle et VoiceOver disent.
    @State private var current: String?
    @State private var height: CGFloat = 0

    /// La largeur du rail, sa cible tactile.
    static let width: CGFloat = MeeshyControlSize.tapTarget
    /// La place que la liste laisse au rail, à droite : ses lignes gardent leur propre marge (16 à 20 pt) sous lui.
    static let listInset: CGFloat = width - MeeshySpacing.lg
    static let bubbleSide: CGFloat = 56

    var body: some View {
        letters
            .frame(width: Self.width)
            .contentShape(Rectangle())
            .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { height = $0 }
            .gesture(
                DragGesture(minimumDistance: 0)
                    .onChanged { value in touch(atY: value.location.y) }
                    .onEnded { _ in touched = nil }
            )
            .overlay(alignment: .topTrailing) { bubble }
            .padding(.vertical, MeeshySpacing.xs)
            .accessibilityElement(children: .ignore)
            .accessibilityLabel(AlphabetIndexCopy.label)
            .accessibilityValue(current.map(AlphabetIndexCopy.spoken) ?? "")
            .accessibilityAdjustableAction { direction in
                switch direction {
                case .increment: step(by: 1)
                case .decrement: step(by: -1)
                @unknown default: break
                }
            }
            .accessibilityIdentifier(identifier)
    }

    private var letters: some View {
        VStack(spacing: 0) {
            ForEach(AlphabetIndex.letters, id: \.self) { letter in
                Text(verbatim: letter)
                    .font(.caption2.weight(.bold))
                    .foregroundStyle(tint(of: letter))
                    .frame(maxWidth: .infinity)
            }
        }
        .dynamicTypeSize(...DynamicTypeSize.large)
    }

    /// Une lettre remplie se lit pleinement ; une lettre vide, plus pâle (indigo-300), reste touchable.
    private func tint(of letter: String) -> Color {
        let isDark = colorScheme == .dark
        guard filled.contains(letter) else { return isDark ? MeeshyColors.indigo700 : MeeshyColors.indigo300 }
        return isDark ? MeeshyColors.indigo300 : MeeshyColors.indigo600
    }

    /// La bulle, à gauche du rail, à la hauteur du doigt : la lettre où la liste se trouve. Décorative.
    @ViewBuilder
    private var bubble: some View {
        if let touched, let current {
            Text(verbatim: current)
                .font(.title.weight(.bold))
                .foregroundStyle(Color.white)
                .frame(width: Self.bubbleSide, height: Self.bubbleSide)
                .background(Circle().fill(MeeshyColors.indigo500))
                .offset(x: -(Self.width + MeeshySpacing.sm),
                        y: CGFloat(AlphabetIndex.center(of: touched, height: Double(height))) - Self.bubbleSide / 2)
                .allowsHitTesting(false)
                .accessibilityHidden(true)
        }
    }

    /// Le doigt passe sur une lettre : la liste va à la lettre remplie qu'elle désigne ; l'haptique marque chaque
    /// nouvelle lettre atteinte.
    private func touch(atY y: CGFloat) {
        let letter = AlphabetIndex.letter(atY: Double(y), height: Double(height))
        touched = letter
        guard let target = AlphabetIndex.target(for: letter, among: filled), target != current else { return }
        current = target
        HapticFeedback.light()
        onSelect(target)
    }

    private func step(by offset: Int) {
        guard let next = AlphabetIndex.step(from: current, by: offset, among: filled) else { return }
        current = next
        onSelect(next)
    }
}

/// L'en-tête d'une lettre dans une liste groupée : la lettre seule, en-tête pour VoiceOver.
struct AlphabetLetterHeader: View, Equatable {
    let letter: String

    @Environment(\.colorScheme) private var colorScheme

    /// Feuille : seule la lettre compte, le thème passe par l'environnement.
    static func == (lhs: AlphabetLetterHeader, rhs: AlphabetLetterHeader) -> Bool {
        lhs.letter == rhs.letter
    }

    var body: some View {
        Text(verbatim: letter)
            .font(.footnote.weight(.bold))
            .foregroundStyle(colorScheme == .dark ? MeeshyColors.indigo300 : MeeshyColors.indigo600)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(.horizontal, MeeshySpacing.xl)
            .padding(.top, MeeshySpacing.sm)
            .padding(.bottom, MeeshySpacing.xxs)
            .accessibilityLabel(AlphabetIndexCopy.spoken(letter))
            .accessibilityAddTraits(.isHeader)
    }
}

/// Les mots de l'index alphabétique.
enum AlphabetIndexCopy {
    static var label: String {
        String(localized: "contacts.index.label", defaultValue: "Index alphabétique", bundle: .main)
    }

    /// Ce que VoiceOver dit d'une lettre : la lettre, ou « Autres » pour « # ».
    static func spoken(_ letter: String) -> String {
        guard letter == AlphabetIndex.other else { return letter }
        return String(localized: "contacts.index.other", defaultValue: "Autres", bundle: .main)
    }
}
