import SwiftUI
import MeeshySDK
import MeeshyUI

struct SecurityEmailSection: View {
    let user: MeeshyUser?

    @Environment(\.scenePhase) private var scenePhase
    @EnvironmentObject private var authManager: AuthManager
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    private var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    @State private var isEditingEmail = false
    @State private var newEmail = ""
    @State private var emailLoading = false
    @State private var emailSent = false
    @State private var emailError: String?
    @State private var resendCooldown = 0
    @State private var resendTimer: Timer?
    @StateObject private var confirmation = EmailChangeConfirmation()

    private let accentColor = "6366F1"

    var body: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            SettingsSectionHeader(title: String(localized: "settings.security.email", defaultValue: "E-mail", bundle: .main), icon: "envelope.fill", color: accentColor)

            SettingsSentence(text: String(localized: "settings.security.email.summary", defaultValue: "Vérifié, il sert à récupérer votre compte et à publier.", bundle: .main))

            VStack(spacing: 0) {
                currentEmailRow

                if isEditingEmail {
                    emailEditContent
                } else if emailSent {
                    emailSentContent
                } else {
                    idleActions
                }

                if let emailError {
                    Text(emailError)
                        .font(.caption.weight(.medium))
                        .foregroundStyle(MeeshyColors.error)
                        .padding(.horizontal, MeeshySpacing.mdPlus)
                        .padding(.bottom, MeeshySpacing.smPlus)
                        .transition(.opacity)
                }
            }
            .meeshyMotion(.rise, value: emailError)
            .background(SettingsSectionBackground(tint: accentColor))
        }
        .onDisappear {
            resendTimer?.invalidate()
            resendTimer = nil
        }
        .adaptiveOnChange(of: scenePhase) { _, newPhase in
            if newPhase == .active, emailSent {
                Task { await authManager.checkExistingSession() }
            }
        }
    }

    /// L'adresse elle-même et son badge : l'en-tête dit déjà « E-mail » avec
    /// son enveloppe, la rangée ne le redit pas. VoiceOver entend « E-mail
    /// actuel, adresse, Vérifié ».
    private var currentEmailRow: some View {
        HStack(spacing: MeeshySpacing.md) {
            Text(user?.email ?? String(localized: "settings.security.not_set", defaultValue: "Non défini", bundle: .main))
                .font(.subheadline.weight(.medium))
                .foregroundColor(user?.email != nil ? theme.textPrimary : theme.textMuted)

            Spacer()

            if let email = user?.email, !email.isEmpty {
                SecurityVerificationBadge(verified: user?.emailVerifiedAt != nil)
            }
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.vertical, MeeshySpacing.smPlus)
        .accessibilityElement(children: .combine)
        .accessibilityLabel(String(localized: "settings.security.email.current", defaultValue: "E-mail actuel", bundle: .main))
    }

    private var idleActions: some View {
        HStack(spacing: 0) {
            Button {
                animate {
                    isEditingEmail = true
                }
            } label: {
                HStack(spacing: MeeshySpacing.sm) {
                    Image(systemName: "pencil")
                        .font(.caption.weight(.semibold))
                    Text(String(localized: "common.edit", defaultValue: "Modifier", bundle: .main))
                        .font(.footnote.weight(.semibold))
                }
                .foregroundColor(MeeshyColors.indigo500)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.vertical, MeeshySpacing.sm)
                .contentShape(SettingsVerticalSlackShape.compactText)
            }

            if let email = user?.email, !email.isEmpty, user?.emailVerifiedAt == nil {
                Button {
                    newEmail = email
                    submitEmailChange()
                } label: {
                    HStack(spacing: MeeshySpacing.sm) {
                        SecurityVerifyGlyph(isSending: emailLoading)
                        Text(String(localized: "common.verify", defaultValue: "Vérifier", bundle: .main))
                            .font(.footnote.weight(.semibold))
                    }
                    .foregroundColor(MeeshyColors.success)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.sm)
                    .contentShape(SettingsVerticalSlackShape.compactText)
                }
                .disabled(emailLoading)
            }

            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
        .padding(.bottom, MeeshySpacing.smPlus)
    }

    private var emailEditContent: some View {
        VStack(spacing: MeeshySpacing.smPlus) {
            HStack(spacing: MeeshySpacing.md) {
                SecurityFieldIcon("at", color: accentColor)

                TextField(String(localized: "settings.security.email.new", defaultValue: "Nouvel e-mail", bundle: .main), text: $newEmail)
                    .font(.subheadline.weight(.medium))
                    .foregroundStyle(theme.textPrimary)
                    .textContentType(.emailAddress)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)
            }
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .padding(.vertical, MeeshySpacing.sm)

            MeeshyButtonPair {
                MeeshyButton(String(localized: "common.send", defaultValue: "Envoyer", bundle: .main),
                             kind: .primary, size: .s36, width: .fill, isPending: emailLoading, action: {
                    submitEmailChange()
                })
                .disabled(!newEmail.contains("@") || emailLoading)
            } secondary: {
                MeeshyButton(String(localized: "common.cancel", defaultValue: "Annuler", bundle: .main),
                             kind: .tinted, size: .s36, width: .fill, tint: theme.textMuted, action: {
                    animate { isEditingEmail = false; newEmail = ""; emailError = nil }
                })
            }
            .padding(.horizontal, MeeshySpacing.mdPlus)
            .padding(.bottom, MeeshySpacing.smPlus)
        }
    }

    private var emailSentContent: some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "envelope.badge.fill")
                    .font(.subheadline)
                    .foregroundStyle(MeeshyColors.success)
                Text(String(localized: "settings.security.email.verification_sent", defaultValue: "E-mail de vérification envoyé", bundle: .main))
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(MeeshyColors.success)
            }
            .padding(.horizontal, MeeshySpacing.mdPlus)

            EmailSpamFolderHint()
                .padding(.horizontal, MeeshySpacing.mdPlus)

            linkConfirmationRow

            Button {
                resendEmailVerification()
            } label: {
                Text(resendCooldown > 0
                     ? "\(String(localized: "settings.security.email.resend", defaultValue: "Renvoyer", bundle: .main)) (\(resendCooldown)s)"
                     : String(localized: "settings.security.email.resend_email", defaultValue: "Renvoyer l'e-mail", bundle: .main))
                    .font(.caption.weight(.semibold))
                    .foregroundColor(resendCooldown > 0 ? theme.textMuted : MeeshyColors.indigo500)
                    .padding(.horizontal, MeeshySpacing.mdPlus)
                    .padding(.vertical, MeeshySpacing.sm)
                    .contentShape(SettingsVerticalSlackShape.compactText)
            }
            .disabled(resendCooldown > 0)
            .padding(.bottom, MeeshySpacing.smPlus)
        }
    }

    /// Le lien reçu sur la nouvelle adresse, collé ici, termine le changement
    /// sans quitter l'application (#4362).
    private var linkConfirmationRow: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xsPlus) {
            Text(String(localized: "settings.security.email.paste_hint", defaultValue: "Collez ici le lien reçu par e-mail à la nouvelle adresse pour terminer.", bundle: .main))
                .font(.caption)
                .foregroundStyle(theme.textMuted)
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: MeeshySpacing.smPlus) {
                TextField(String(localized: "settings.security.email.paste_link", defaultValue: "Coller le lien reçu", bundle: .main), text: $confirmation.pastedLink)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(theme.textPrimary)
                    .textContentType(.URL)
                    .keyboardType(.URL)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled(true)
                    .submitLabel(.done)
                    .onSubmit(confirmEmailChange)
                    .accessibilityIdentifier("settings.security.email.pasteLink")

                MeeshyButton(String(localized: "common.confirm", defaultValue: "Confirmer", bundle: .main),
                             kind: .primary, size: .s36, isPending: confirmation.isConfirming,
                             action: confirmEmailChange)
                .disabled(!confirmation.canConfirm)
                .accessibilityIdentifier("settings.security.email.confirmLink")
            }

            if let error = confirmation.error {
                Text(error)
                    .font(.caption.weight(.medium))
                    .foregroundStyle(MeeshyColors.error)
            }
        }
        .padding(.horizontal, MeeshySpacing.mdPlus)
    }

    // MARK: - Actions

    private func confirmEmailChange() {
        Task {
            guard await confirmation.confirm() else { return }
            resendTimer?.invalidate()
            resendTimer = nil
            resendCooldown = 0
            animate {
                emailSent = false
                newEmail = ""
            }
        }
    }

    /// Un changement d'étape se fond ; sous « Réduire les animations », un
    /// fondu court remplace le ressort.
    private func animate(_ change: () -> Void) {
        meeshyWithMotion(.rise, reduceMotion: reduceMotion, change)
    }

    /// Un second toucher pendant l'envoi n'envoie pas un second e-mail.
    private func submitEmailChange() {
        guard !emailLoading else { return }
        emailLoading = true
        emailError = nil

        Task {
            do {
                _ = try await UserService.shared.changeEmail(ChangeEmailRequest(newEmail: newEmail))
                HapticFeedback.success()
                animate {
                    emailSent = true
                    isEditingEmail = false
                }
                startResendCooldown()
            } catch let error as MeeshyError {
                HapticFeedback.error()
                emailError = error.errorDescription
            } catch {
                HapticFeedback.error()
                emailError = String(localized: "common.error.generic", defaultValue: "Une erreur est survenue", bundle: .main)
            }
            emailLoading = false
        }
    }

    private func resendEmailVerification() {
        guard resendCooldown == 0 else { return }

        Task {
            do {
                _ = try await UserService.shared.resendEmailChangeVerification()
                HapticFeedback.success()
                startResendCooldown()
            } catch {
                HapticFeedback.error()
                emailError = String(localized: "settings.security.email.resend_failed", defaultValue: "Impossible de renvoyer l'e-mail", bundle: .main)
            }
        }
    }

    private func startResendCooldown() {
        resendCooldown = 60
        resendTimer?.invalidate()
        resendTimer = Timer.scheduledTimer(withTimeInterval: 1, repeats: true) { _ in
            Task { @MainActor in
                resendCooldown -= 1
                if resendCooldown <= 0 {
                    resendTimer?.invalidate()
                    resendTimer = nil
                }
            }
        }
    }
}
