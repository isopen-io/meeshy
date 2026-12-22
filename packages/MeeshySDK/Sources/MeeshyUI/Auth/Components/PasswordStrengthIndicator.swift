import SwiftUI

public struct PasswordStrengthIndicator: View {
    let password: String

    @Environment(\.colorScheme) private var colorScheme

    public init(password: String) {
        self.password = password
    }

    private var strength: Int { PasswordStrengthRecipe.score(password) }

    /// **La JUMELLE trouvée en fermant #4431**, et sa portée est plus large que
    /// l'originale : ces six mots sont lus par quiconque CRÉE un compte, sur
    /// six des sept langues servies, depuis toujours.
    ///
    /// C'est la forme exacte du défaut du composer — des littéraux français
    /// rendus comme valeur, jamais comme `defaultValue`, donc invisibles au
    /// cliquet de localisation qui ne balaie que les `defaultValue:`. Ce qui
    /// diffère est le hasard : le rail *trailing* a rendu les six premiers
    /// VISIBLES en permanence ; ceux-ci n'ont jamais eu besoin de l'être pour
    /// être faux.
    private var label: String {
        switch strength {
        case 0: return String(localized: "auth.password.strength.veryWeak",
                              defaultValue: "Trop faible", bundle: .module)
        case 1: return String(localized: "auth.password.strength.weak",
                              defaultValue: "Faible", bundle: .module)
        case 2: return String(localized: "auth.password.strength.medium",
                              defaultValue: "Moyen", bundle: .module)
        case 3: return String(localized: "auth.password.strength.good",
                              defaultValue: "Bon", bundle: .module)
        case 4: return String(localized: "auth.password.strength.strong",
                              defaultValue: "Fort", bundle: .module)
        case 5: return String(localized: "auth.password.strength.excellent",
                              defaultValue: "Excellent", bundle: .module)
        default: return ""
        }
    }

    private var isDark: Bool { colorScheme == .dark }

    public var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            HStack(spacing: MeeshySpacing.xs) {
                ForEach(0..<5, id: \.self) { index in
                    RoundedRectangle(cornerRadius: 2)
                        .fill(index < strength
                              ? PasswordStrengthRecipe.barColor(score: strength, isDark: isDark)
                              : MeeshyColors.controlFill(isDark: isDark))
                        .frame(height: 4)
                }
            }
            .meeshyMotion(.rise, value: strength)

            if !password.isEmpty {
                Text(label)
                    .font(.caption2)
                    .foregroundStyle(PasswordStrengthRecipe.labelInk(score: strength, isDark: isDark))
            }
        }
    }
}

/// Le ton de la jauge : alerte, réserve ou réussite.
nonisolated enum PasswordStrengthTone: Equatable, Sendable {
    case error
    case warning
    case success
}

/// La loi pure de la jauge (#25800) : le score (0 à 5), son ton, et ses deux
/// couleurs — la barre en jeton de la charte, le libellé en ENCRE lisible (AA)
/// sur le fond clair comme sur le sombre.
nonisolated enum PasswordStrengthRecipe {
    static let maximumScore = 5

    private static let symbols = CharacterSet(charactersIn: "!@#$%^&*()_+-=[]{}|;:,.<>?")

    static func score(_ password: String) -> Int {
        let criteria = [
            password.count >= 8,
            password.count >= 12,
            password.rangeOfCharacter(from: .uppercaseLetters) != nil,
            password.rangeOfCharacter(from: .lowercaseLetters) != nil,
            password.rangeOfCharacter(from: .decimalDigits) != nil,
            password.rangeOfCharacter(from: symbols) != nil,
        ]
        return min(criteria.filter { $0 }.count, maximumScore)
    }

    static func tone(score: Int) -> PasswordStrengthTone {
        switch score {
        case ...1: return .error
        case 2...3: return .warning
        default: return .success
        }
    }

    /// Le libellé et la barre partagent la même encre : sur fond clair, la
    /// variante « encre » qui tient l'AA ; sur fond sombre, le jeton vif.
    static func labelInk(score: Int, isDark: Bool) -> Color {
        barColor(score: score, isDark: isDark)
    }

    static func barColor(score: Int, isDark: Bool) -> Color {
        switch tone(score: score) {
        case .error: return AuthInk.error(isDark: isDark)
        case .warning: return isDark ? MeeshyColors.warning : MeeshyColors.warningInk
        case .success: return isDark ? MeeshyColors.success : MeeshyColors.successInk
        }
    }

    static func labelInkHex(score: Int, isDark: Bool) -> String {
        switch tone(score: score) {
        case .error: return AuthInk.errorHex(isDark: isDark)
        case .warning: return isDark ? MeeshyColors.warningHex : MeeshyColors.warningInkHex
        case .success: return isDark ? MeeshyColors.successHex : MeeshyColors.successInkHex
        }
    }
}
