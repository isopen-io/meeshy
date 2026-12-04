import MeeshyUI
import SwiftUI
import UIKit

/// Le pavé de code du Kernel (K57, N1, N3, N9) : points de saisie, pavé de
/// 44 pt, bascule vers un code alphanumérique, secousse et haptique d'échec.
/// VoiceOver annonce « chiffre saisi », jamais le chiffre.
struct KernelPinPad: View {
    let title: String
    var subtitle: String?
    var warning: String?
    var minimumLength: Int = 6
    var isWorking: Bool = false
    /// Incrémenté par l'hôte à chaque refus : déclenche secousse et haptique.
    var rejection: Int = 0
    let onSubmit: (String) -> Void

    @State private var code = ""
    @State private var alphanumeric = false
    @State private var shake: CGFloat = 0
    @FocusState private var fieldFocused: Bool

    private let pinLength = 6

    var body: some View {
        VStack(spacing: 20) {
            header
            if alphanumeric { alphanumericField } else { dots }
            if let warning {
                Text(warning)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .multilineTextAlignment(.center)
                    .accessibilityAddTraits(.isStaticText)
                    .meeshyPopTransition()
            }
            if alphanumeric { submitButton } else { pad }
            Button(alphanumeric
                   ? String(localized: "kernel.pin.useDigits", defaultValue: "Code à chiffres")
                   : String(localized: "kernel.pin.useAlphanumeric", defaultValue: "Code alphanumérique")) {
                code = ""
                alphanumeric.toggle()
                fieldFocused = alphanumeric
            }
            .font(.footnote)
        }
        .padding(24)
        .modifier(KernelShake(amount: shake))
        .adaptiveOnChange(of: rejection) { _, _ in
            code = ""
            UINotificationFeedbackGenerator().notificationOccurred(.error)
            withAnimation(.default) { shake += 1 }
        }
        .disabled(isWorking)
    }

    private var header: some View {
        VStack(spacing: 6) {
            Image(systemName: "lock.fill").font(.title2).accessibilityHidden(true)
            Text(title).font(.title3.weight(.semibold)).multilineTextAlignment(.center)
            if let subtitle {
                Text(subtitle).font(.subheadline).foregroundStyle(.secondary).multilineTextAlignment(.center)
            }
        }
    }

    private var dots: some View {
        HStack(spacing: 14) {
            ForEach(0..<max(pinLength, code.count), id: \.self) { index in
                Circle()
                    .strokeBorder(Color.primary.opacity(0.4), lineWidth: 1.5)
                    .background(Circle().fill(index < code.count ? Color.primary : Color.clear))
                    .frame(width: 14, height: 14)
            }
        }
        .accessibilityElement()
        .accessibilityLabel(String(localized: "kernel.pin.count", defaultValue: "\(code.count) chiffres saisis"))
    }

    private var alphanumericField: some View {
        SecureField(String(localized: "kernel.pin.placeholder", defaultValue: "Code"), text: $code)
            .textContentType(.oneTimeCode)
            .autocorrectionDisabled()
            .textInputAutocapitalization(.never)
            .focused($fieldFocused)
            .submitLabel(.go)
            .onSubmit(submit)
            .padding(12)
            .background(RoundedRectangle(cornerRadius: 12).fill(Color(.secondarySystemBackground)))
    }

    private var submitButton: some View {
        MeeshyButton(String(localized: "kernel.pin.submit", defaultValue: "Valider"),
                     width: .fill, isPending: isWorking,
                     disabledReason: code.count < minimumLength ? String(localized: "kernel.pin.tooShort", defaultValue: "Code trop court") : nil,
                     action: submit)
    }

    private var pad: some View {
        let keys = ["1", "2", "3", "4", "5", "6", "7", "8", "9", "", "0", "⌫"]
        return LazyVGrid(columns: Array(repeating: GridItem(.fixed(76), spacing: 18), count: 3), spacing: 14) {
            ForEach(keys, id: \.self) { key in
                if key.isEmpty {
                    Color.clear.frame(height: 64)
                } else {
                    Button { tap(key) } label: {
                        Text(key).font(.title.weight(.medium)).frame(width: 72, height: 64)
                            .background(Circle().fill(Color(.secondarySystemBackground)))
                    }
                    .buttonStyle(.plain)
                    .accessibilityLabel(key == "⌫"
                        ? String(localized: "kernel.pin.delete", defaultValue: "Effacer")
                        : String(localized: "kernel.pin.digit", defaultValue: "Chiffre"))
                }
            }
        }
    }

    private func tap(_ key: String) {
        UIImpactFeedbackGenerator(style: .light).impactOccurred()
        if key == "⌫" {
            if !code.isEmpty { code.removeLast() }
            return
        }
        code.append(key)
        UIAccessibility.post(notification: .announcement,
                             argument: String(localized: "kernel.pin.entered", defaultValue: "Chiffre saisi"))
        if code.count >= pinLength { submit() }
    }

    private func submit() {
        guard code.count >= minimumLength else { return }
        let value = code
        onSubmit(value)
    }
}

/// La secousse d'un refus.
struct KernelShake: GeometryEffect {
    var amount: CGFloat
    var animatableData: CGFloat {
        get { amount }
        set { amount = newValue }
    }

    func effectValue(size: CGSize) -> ProjectionTransform {
        ProjectionTransform(CGAffineTransform(translationX: 10 * sin(amount * .pi * 4), y: 0))
    }
}

/// Codes refusés à la création (N1) : trop courts, triviaux, répétitifs.
enum KernelCodeRule {
    static func rejection(for code: String) -> String? {
        if code.count < 6 {
            return String(localized: "kernel.code.tooShort", defaultValue: "6 caractères au moins.")
        }
        let digits = Array(code)
        if Set(digits).count == 1 {
            return String(localized: "kernel.code.repeated", defaultValue: "Un code fait d'un seul caractère se devine trop vite.")
        }
        let ascending = "0123456789012345", descending = "9876543210987654"
        if ascending.contains(code) || descending.contains(code) {
            return String(localized: "kernel.code.sequence", defaultValue: "Une suite comme 123456 se devine trop vite.")
        }
        return nil
    }
}
