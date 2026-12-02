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
        .opacity(showFields ? 1 : 0)
        .offset(y: showFields ? 0 : MeeshySpacing.xxxl)
    }

    private var savedAccountsList: some View {
        VStack(spacing: MeeshySpacing.md) {
            ForEach(authManager.savedAccounts) { account in
                savedAccountRow(account)
                    .contextMenu {
                        Button(role: .destructive) {
                            withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) {
                                authManager.removeSavedAccount(userId: account.id)
                            }
                        } label: {
                        Label(String(localized: "auth.login.remove_account", bundle: .main), systemImage: "trash")
                        }
                    }
            }

            errorRow

            Button {
                withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) {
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

    private func savedAccountRow(_ account: SavedAccount) -> some View {
        let status = SavedAccountStatus.of(
            account,
            activeId: nil,
            isPreserved: authManager.hasPreservedSession(for: account.id)
        )
        return Button {
            HapticFeedback.light()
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
        .buttonStyle(.plain)
        .bounceOnTap()
        .accessibilityIdentifier("auth.login.account.\(account.username)")
    }

    func select(_ account: SavedAccount) {
        adoptEnvironment(of: account)
        withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) {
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
                Button {
                    HapticFeedback.light()
                    withAnimation(.spring(response: 0.4, dampingFraction: 0.8)) {
                        selectedAccount = nil
                        accountPassword = ""
                    }
                } label: {
                    // Chrome de retour : glyphe centré dans un cadre de tap fixe 36×36
                    // (doctrine 82i) — gardé figé pour ne pas déborder le cercle.
                    Image(systemName: "chevron.backward")
                        .font(MeeshyFont.relative(MeeshyFont.headlineSize - 1, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                        .meeshyTapTarget() // HIG minimum 44pt
                        .background(
                            Circle().fill(theme.inputBackground)
                        )
                }
                .bounceOnTap(scale: 0.90)
                .accessibilityLabel(String(localized: "a11y.back", bundle: .main))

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
            loginButton(action: attemptAccountLogin, disabled: accountPassword.isEmpty)
        }
    }
}
