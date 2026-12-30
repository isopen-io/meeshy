import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

extension LoginView {
    // MARK: - Account Picker Section

    var accountPickerSection: some View {
        VStack(spacing: MeeshySpacing.lg) {
            if let account = selectedAccount {
                selectedAccountView(account)
            } else {
                savedAccountsList
            }
        }
        .padding(.horizontal, MeeshySpacing.xxxl)
    }

    private var savedAccountsList: some View {
        VStack(spacing: MeeshySpacing.md) {
            // Plus de comptes que l'écran n'en montre : la liste prend la place laissée par les autres (`layoutPriority`), puis défile ;
            // « Autre compte » reste dessous.
            LoginFittingScroll { savedAccountRows }

            errorRow

            Button {
                meeshyWithMotion(.travel, reduceMotion: reduceMotion) {
                    showNormalLogin = true
                }
            } label: {
                Text(String(localized: "auth.login.other_account", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .frame(maxWidth: .infinity)
                    .padding(.vertical, MeeshySpacing.md)
            }
            .bounceOnTap(scale: 0.94)
            .padding(.top, MeeshySpacing.xs)
        }
    }

    private var savedAccountRows: some View {
        VStack(spacing: MeeshySpacing.md) {
            ForEach(authManager.savedAccounts) { account in
                savedAccountRow(account)
                    .contextMenu {
                        Button(role: .destructive) {
                            meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                                authManager.removeSavedAccount(userId: account.id)
                            }
                        } label: {
                            Label(String(localized: "auth.login.remove_account", bundle: .main), systemImage: "trash")
                        }
                    }
            }
        }
    }

    private func savedAccountRow(_ account: SavedAccount) -> some View {
        let status = SavedAccountStatus.of(
            account,
            activeId: nil,
            isPreserved: authManager.hasPreservedSession(for: account.id)
        )
        return Button {
            // #8286 — un compte GARDÉ s'ouvre sans mot de passe.
            if status.opensWithoutPassword {
                Task { await authManager.switchAccount(to: account.id) }
                return
            }
            select(account)
        } label: {
            SavedAccountRow(
                account: account,
                status: status,
                textPrimary: theme.textPrimary,
                textMuted: theme.textMuted,
                fill: theme.inputBackground,
                stroke: theme.inputBorder.opacity(0.3)
            )
        }
        // L'appui se dit par le style : le geste de `bounceOnTap` retenait le défilement de la liste.
        .buttonStyle(MeeshyPointerButtonStyle())
        .accessibilityIdentifier("auth.login.account.\(account.username)")
    }

    func select(_ account: SavedAccount) {
        adoptEnvironment(of: account)
        meeshyWithMotion(.travel, reduceMotion: reduceMotion) {
            selectedAccount = account
            username = account.username
            accountPassword = Self.isSimulator ? (Self.debugAutofillPassword ?? "") : ""
        }
        delayed.run(after: .milliseconds(350)) {
            focusedField = .accountPassword
        }
    }

    /// #8286 — proposée dès qu'un AUTRE compte garde sa session ; le premier
    /// compte de l'appareil est gardé sans question.
    @ViewBuilder
    var keepSignedInToggle: some View {
        if authManager.offersKeepSignedIn {
            Toggle(isOn: $keepSignedIn) {
                Text(String(localized: "accounts.keep_signed_in", defaultValue: "Rester connecté sur cet appareil", bundle: .main))
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(theme.textPrimary)
            }
            .tint(MeeshyColors.indigo500)
            .accessibilityIdentifier("auth.login.keep_signed_in")
        }
    }

    private func selectedAccountView(_ account: SavedAccount) -> some View {
        VStack(spacing: MeeshySpacing.lg) {
            // Back + selected account header
            HStack(spacing: MeeshySpacing.md) {
                loginBackButton(label: String(localized: "a11y.back", bundle: .main)) {
                    selectedAccount = nil
                    accountPassword = ""
                }

                accountAvatar(account, size: 40)

                VStack(alignment: .leading, spacing: 1) { // Tight typography
                    Text(account.shortName)
                        .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                        .foregroundStyle(theme.textPrimary)
                    Text("@\(account.username)")
                        .font(MeeshyFont.relative(MeeshyFont.captionSize))
                        .foregroundStyle(theme.textMuted)
                }

                Spacer()
            }

            // Password field
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: "lock.fill")
                    .foregroundStyle(MeeshyColors.purple600.opacity(0.7))
                    .frame(width: MeeshySpacing.xl)
                    .accessibilityHidden(true)
                MeeshyPasswordField(
                    String(localized: "auth.password.placeholder", bundle: .main),
                    text: $accountPassword,
                    role: .current,
                    focus: $focusedField,
                    equals: .accountPassword,
                    eyeColor: theme.textMuted
                )
                .foregroundColor(theme.textPrimary)
                .submitLabel(.go)
                .onSubmit { attemptAccountLogin() }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(theme.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.md)
                            .stroke(
                                focusedField == .accountPassword
                                    ? MeeshyColors.purple600.opacity(0.6)
                                    : theme.inputBorder.opacity(0.3),
                                lineWidth: 1
                            )
                    )
            )
            .bounceOnFocus(focusedField == .accountPassword)

            keepSignedInToggle

            errorRow

            // Login button
            loginButton(action: attemptAccountLogin, disabled: !LoginDoor.acceptsPassword(accountPassword))
        }
    }
}

/// Aussi haut que son contenu, il défile dès que la place manque. Il se mesure au lieu de choisir entre deux candidats : iOS 26
/// les construirait sur le rendu asynchrone, où l'isolation des avatars au main actor arrête l'app (#9135).
struct LoginFittingScroll<Content: View>: View {
    @ViewBuilder let content: Content
    @State private var natural: CGFloat = .infinity
    @State private var room: CGFloat = 0

    private var overflows: Bool { natural.isFinite && natural > room + 1 }

    var body: some View {
        ScrollView(showsIndicators: overflows) {
            content.onGeometryChange(for: CGFloat.self) { $0.size.height } action: { natural = $0 }
        }
        .scrollDisabled(!overflows)
        .frame(maxHeight: natural)
        .onGeometryChange(for: CGFloat.self) { $0.size.height } action: { room = $0 }
    }
}
