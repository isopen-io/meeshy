import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

extension LoginView {
    // MARK: - Actions

    /// Le premier compte est gardé ; les suivants, selon la case.
    private var keepsNewSession: Bool {
        authManager.offersKeepSignedIn ? keepSignedIn : true
    }

    /// « Me connecter » (#23997) : la porte se lit dans ce qui est saisi
    /// (`LoginDoor`) — mot de passe rempli, la connexion ; vide avec une
    /// adresse, le code et le lien partent ; vide sans adresse, le refus se
    /// dit sous les champs.
    func attemptContinue() {
        guard !username.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { return }
        focusedField = nil
        showError = false
        doorError = nil
        loginRefusal = nil
        switch LoginDoor.resolve(identifier: username, password: password) {
        case .password:
            attemptLogin()
        case .emailCode:
            requestEmailCode()
        case .needsPasswordOrEmail:
            refuseDoor(String(
                localized: "auth.login.door.needsPasswordOrEmail",
                defaultValue: "Saisissez votre mot de passe, ou votre e-mail pour recevoir un code.",
                bundle: .main
            ))
            focusedField = .password
        }
    }

    private func attemptLogin() {
        Task {
            let outcome = await authManager.login(username: username, password: password, keepSignedIn: keepsNewSession)
            if outcome == .failed {
                meeshyWithMotion(.rise, reduceMotion: reduceMotion) { passwordWasRefused = true }
            }
            presentRefusalIfNeeded(outcome)
            presentCodeEntryIfNeeded(outcome, password: password)
        }
    }

    /// Le refus qui aide (#25978, #25979) : le texte du catalogue, annoncé à
    /// VoiceOver. Un compte sans mot de passe ne marque pas le mot de passe
    /// comme faux : le champ se vide, et le bouton devient « Envoyer un lien de
    /// connexion par e-mail » dès que l'identifiant est une adresse — un geste.
    private func presentRefusalIfNeeded(_ outcome: LoginOutcome) {
        guard case .refused(let refusal) = outcome else { return }
        HapticFeedback.error()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
            loginRefusal = refusal
            showError = true
        }
        UIAccessibility.post(notification: .announcement, argument: LoginRefusalText.message(for: refusal))
        guard refusal == .passwordNotSet else { return }
        password = ""
        accountPassword = ""
        focusedField = SignupForm.isEmailValid(username) ? nil : .username
    }

    /// Le chemin de `MagicLinkView` (`AuthService.requestEmailCode`, lié à
    /// cet appareil par `linkDeviceHash`), jamais une seconde machine : le
    /// code et le lien partent, puis SON attente s'ouvre, déjà envoyée.
    private func requestEmailCode() {
        guard !isRequestingEmailCode else { return }
        let email = LoginDoor.normalizedEmail(username)
        isRequestingEmailCode = true
        Task {
            do {
                let dispatch = try await linkRequester.requestEmailCode(email: email)
                isRequestingEmailCode = false
                sentEmailCode = SentEmailCode(email: email, dispatch: dispatch)
            } catch {
                isRequestingEmailCode = false
                refuseDoor(EmailProofErrorText.sendMessage(for: error))
            }
        }
    }

    private func refuseDoor(_ message: String) {
        HapticFeedback.error()
        meeshyWithMotion(.rise, reduceMotion: reduceMotion) { doorError = message }
        UIAccessibility.post(notification: .announcement, argument: message)
    }


    /// La présentation d'accès est partie : la session prouvée peut s'ouvrir
    /// (#8059, #8076) — sauf si une autre porte a pris sa place.
    func accessPresentationDismissed() {
        guard !hasAccessPresentation else { return }
        sessionGate.presentationEnded()
    }

    private func presentCodeEntryIfNeeded(_ outcome: LoginOutcome, password: String) {
        guard case .verificationRequired(let pending) = outcome else { return }
        codeEntry = CodeEntryContext(pending: pending, password: password)
    }

    func attemptAccountLogin() {
        focusedField = nil
        showError = false
        loginRefusal = nil
        guard let account = selectedAccount else { return }
        Task {
            let outcome = await authManager.login(username: account.username, password: accountPassword, keepSignedIn: keepsNewSession)
            presentRefusalIfNeeded(outcome)
            presentCodeEntryIfNeeded(outcome, password: accountPassword)
        }
    }

    var twoFactorSection: some View {
        VStack(spacing: MeeshySpacing.lg) {
            Text(String(localized: "auth.login.two_factor.title", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize + 2, weight: .bold, design: .rounded))
                .foregroundColor(theme.textPrimary)
                .padding(.bottom, MeeshySpacing.xs)

            Text(String(localized: "auth.login.two_factor.description", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(theme.textMuted)
                .multilineTextAlignment(.center)
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.bottom, MeeshySpacing.md)

            // Code Input
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: "key.fill")
                    .foregroundStyle(MeeshyColors.purple600.opacity(0.7))
                    .frame(width: MeeshySpacing.xl)
                    .accessibilityHidden(true)
                TextField(String(localized: "auth.login.two_factor.placeholder", bundle: .main), text: $twoFactorCode)
                    .keyboardType(.numberPad)
                    .textContentType(.oneTimeCode)
                    .focused($focusedField, equals: .twoFactorCode)
                    .foregroundStyle(theme.textPrimary)
                    .submitLabel(.go)
                    .onSubmit { attempt2FALogin() }
                    .accessibilityLabel(String(localized: "auth.login.two_factor.label", bundle: .main))
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(theme.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.md)
                            .stroke(
                                focusedField == .twoFactorCode
                                    ? MeeshyColors.purple600.opacity(0.6)
                                    : theme.inputBorder.opacity(0.3),
                                lineWidth: 1
                            )
                    )
            )
            .bounceOnFocus(focusedField == .twoFactorCode)

            errorRow

            // Action Buttons
            VStack(spacing: MeeshySpacing.sm) {
                loginButton(action: attempt2FALogin, disabled: twoFactorCode.count < 6)
                
                Button {
                    meeshyWithMotion(.rise, reduceMotion: reduceMotion) {
                        authManager.requires2FA = false
                        authManager.twoFactorToken = nil
                        twoFactorCode = ""
                    }
                } label: {
                    Text(String(localized: "common.cancel", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .foregroundStyle(theme.textMuted)
                        .frame(maxWidth: .infinity)
                        .padding(.vertical, MeeshySpacing.md)
                }
                .bounceOnTap(scale: 0.94)
            }
        }
        .padding(.horizontal, MeeshySpacing.xxxl)
        .onAppear(after: .milliseconds(350)) { focusedField = .twoFactorCode }
    }

    private func attempt2FALogin() {
        focusedField = nil
        Task {
            await authManager.completeLoginWith2FA(code: twoFactorCode)
        }
    }
}
