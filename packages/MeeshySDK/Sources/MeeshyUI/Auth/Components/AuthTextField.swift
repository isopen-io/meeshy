import SwiftUI
import Combine
import MeeshySDK

enum AuthTextFieldFocus: Hashable {
    case input
}

public struct AuthTextField: View {
    let title: String
    let icon: String
    @Binding var text: String
    var isSecure: Bool = false
    var keyboardType: UIKeyboardType = .default
    var autocapitalization: TextInputAutocapitalization = .never
    var validation: ((String) -> String?)? = nil
    /// Pilote l'AutoFill. `.newPassword` sur un champ de définition de mot de
    /// passe est ce qui déclenche la proposition de mot de passe fort ET la
    /// mise à jour de l'entrée au trousseau — sans lui, une réinitialisation
    /// laissait l'ancien mot de passe enregistré dans le gestionnaire.
    var textContentType: UITextContentType? = nil

    @State private var validationError: String?
    @FocusState private var focus: AuthTextFieldFocus?
    private var isFocused: Bool { focus == .input }
    // Leaf field — do not observe the ThemeManager singleton. `colorScheme`
    // keeps theme-flip reactivity; `theme` is accessed non-observingly for its
    // derived input colors.
    @Environment(\.colorScheme) private var colorScheme
    private var theme: ThemeManager { ThemeManager.shared }

    public init(title: String, icon: String, text: Binding<String>,
                isSecure: Bool = false, keyboardType: UIKeyboardType = .default,
                autocapitalization: TextInputAutocapitalization = .never,
                validation: ((String) -> String?)? = nil,
                textContentType: UITextContentType? = nil) {
        self.title = title
        self.icon = icon
        self._text = text
        self.isSecure = isSecure
        self.keyboardType = keyboardType
        self.autocapitalization = autocapitalization
        self.validation = validation
        self.textContentType = textContentType
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: icon)
                    .foregroundStyle(isFocused ? MeeshyColors.brandPrimary : theme.textMuted)
                    .frame(width: 20)

                if isSecure {
                    MeeshyPasswordField(
                        title,
                        text: $text,
                        role: textContentType == .newPassword ? .new : .current,
                        focus: $focus,
                        equals: .input,
                        eyeColor: theme.textMuted
                    )
                } else {
                    TextField(title, text: $text)
                        .focused($focus, equals: .input)
                        .keyboardType(keyboardType)
                        .textContentType(textContentType)
                        .textInputAutocapitalization(autocapitalization)
                        .autocorrectionDisabled()
                }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(theme.inputBackground)
            )
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .strokeBorder(
                        isFocused ? MeeshyColors.brandPrimary.opacity(0.6) :
                            validationError != nil ? AuthInk.error(isDark: colorScheme == .dark).opacity(MeeshyOpacity.strong) :
                            theme.inputBorder.opacity(MeeshyOpacity.medium),
                        lineWidth: 1
                    )
            )

            if let error = validationError {
                Text(error)
                    .font(.caption)
                    .foregroundStyle(AuthInk.error(isDark: colorScheme == .dark))
                    .padding(.leading, MeeshySpacing.xs)
            }
        }
        .adaptiveOnChange(of: text) { _, newValue in
            if let validation {
                validationError = validation(newValue)
            }
        }
    }
}
