import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// Ouvre la session prouvée par le code. L'HÔTE la reçoit et l'appelle dans le
/// `onDismiss` de sa présentation (#8059) : ouvrir la session pendant que la
/// feuille est encore là démonte l'écran de connexion qui la présente, et la
/// feuille reste orpheline, figée sur « Email vérifié ! ».
typealias ProvenSessionOpener = @MainActor () -> Void

struct EmailVerificationView: View {
    @StateObject private var viewModel: EmailVerificationViewModel
    private let onVerified: (@escaping ProvenSessionOpener) -> Void
    /// Le temps de lire « Email vérifié ! » avant que la feuille se referme.
    private static let successPause: Duration = .milliseconds(800)
    private var theme: ThemeManager { ThemeManager.shared }
    @Environment(\.dismiss) private var dismiss

    init(
        email: String,
        password: String? = nil,
        accountCreated: Bool = false,
        pendingSessionToken: String? = nil,
        authService: AuthServiceProviding = AuthService.shared,
        onVerified: @escaping (@escaping ProvenSessionOpener) -> Void
    ) {
        self.onVerified = onVerified
        _viewModel = StateObject(wrappedValue: EmailVerificationViewModel(
            email: email,
            password: password,
            accountCreated: accountCreated,
            pendingSessionToken: pendingSessionToken,
            authService: authService
        ))
    }

    var body: some View {
        NavigationStack {
            ZStack {
                theme.backgroundPrimary.ignoresSafeArea()

                VStack(spacing: 28) {
                    Spacer()
                    headerIcon
                    titleSection
                    subtitleSection
                    EmailCodeEntry(viewModel: viewModel)
                    resendSection
                    Spacer()
                    Spacer()
                }
                .padding(.horizontal, MeeshySpacing.xxl)
                .iPadFormWidth()

                successOverlay
            }
            // L'insertion du voile de succès s'anime depuis son HÔTE (#25800) :
            // posée sur la vue insérée, l'animation n'animait pas son arrivée.
            .meeshyMotion(.rise, value: viewModel.verificationSuccess)
            // #8059 — la vérification réussie REFERME la feuille : l'hôte reçoit
            // de quoi ouvrir la session, la pose une fois la feuille partie.
            .task(id: viewModel.verificationSuccess) {
                guard viewModel.verificationSuccess else { return }
                onVerified(viewModel.openProvenSession)
                _ = await cancellableSleep(for: Self.successPause)
                dismiss()
            }
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                // Le ✕ « Fermer » des portes d'accès (#25800).
                ToolbarItem(placement: .cancellationAction) {
                    Button {
                        dismiss()
                    } label: {
                        Image(systemName: "xmark")
                            .font(MeeshyFont.fixedGlyph(MeeshyFont.headlineSize, weight: .medium))
                            .foregroundStyle(theme.textSecondary)
                    }
                    .accessibilityLabel(String(localized: "emailVerification.nav.close", defaultValue: "Fermer"))
                }
            }
        }
    }

    // MARK: - Header Icon

    private var headerIcon: some View {
        ZStack {
            Circle()
                .fill(MeeshyColors.indigo500.opacity(MeeshyOpacity.light))
                .frame(width: 96, height: 96)

            Image(systemName: "envelope.open.fill")
                .font(.system(.largeTitle).weight(.medium))
                .foregroundStyle(MeeshyColors.brandGradient)
        }
        // Illustration héros décorative — le sens est porté par le titre + le
        // sous-titre adjacents ; masquée pour éviter une annonce parasite.
        .accessibilityHidden(true)
    }

    // MARK: - Title

    private var titleSection: some View {
        Text(String(localized: "emailVerification.title", defaultValue: "Confirmez votre adresse e-mail"))
            .font(.system(.title, design: .rounded).weight(.bold))
            .foregroundStyle(theme.textPrimary)
            .accessibilityAddTraits(.isHeader)
    }

    // MARK: - Subtitle

    /// Un compte NÉ de cette connexion le dit (#8035) ; un compte EXISTANT qui
    /// attend son activation dit pourquoi (#8186) ; où chercher le code, c'est
    /// la ligne des spams d'`EmailCodeEntry` qui le dit, sur chaque écran (#16937).
    private var subtitleSection: some View {
        Text(Self.markdown(viewModel.lead.subtitle(email: viewModel.email)))
            .font(.subheadline)
            .multilineTextAlignment(.center)
            .foregroundStyle(theme.textSecondary)
            .padding(.horizontal, MeeshySpacing.lg)
    }

    private static func markdown(_ text: String) -> AttributedString {
        (try? AttributedString(markdown: text)) ?? AttributedString(text)
    }

    // MARK: - Resend Section

    /// « Renvoyer le code » est un bouton-texte du kit (#25800) : dessiné à
    /// 36 pt, il garde une cible de 44 pt. Ses trois états vivent SUR lui —
    /// repos, en cours (le kit garde le titre et dit « en cours »), confirmé
    /// (« Code renvoyé ! », en vert, éteint).
    private var resendSection: some View {
        MeeshyButton(resendTitle,
                     systemImage: viewModel.resendSuccess ? "checkmark.circle.fill" : "arrow.clockwise",
                     kind: .text, size: .s36,
                     tint: resendTint,
                     isPending: viewModel.isResending) {
            Task { await viewModel.resendCode() }
        }
        .disabled(viewModel.resendSuccess)
        .meeshyMotion(.morph, value: viewModel.resendSuccess)
    }

    /// Au repos, l'encre du kit (indigo lisible sur les deux thèmes) ; une
    /// fois renvoyé, le vert en ENCRE AA sur le fond clair, le vert vif sur
    /// le sombre (#25800) — `success` seul tombe à 1,9:1 sur le blanc.
    private var resendTint: Color? {
        guard viewModel.resendSuccess else { return nil }
        return theme.mode.isDark ? MeeshyColors.success : MeeshyColors.successInk
    }

    private var resendTitle: String {
        viewModel.resendSuccess
            ? String(localized: "emailVerification.resendConfirmed", defaultValue: "Code renvoyé !")
            : String(localized: "emailVerification.resendButton", defaultValue: "Renvoyer le code")
    }

    // MARK: - Success Overlay

    @ViewBuilder
    private var successOverlay: some View {
        if viewModel.verificationSuccess {
            ZStack {
                theme.backgroundPrimary.opacity(MeeshyOpacity.intense)
                    .ignoresSafeArea()

                VStack(spacing: MeeshySpacing.xl) {
                    Image(systemName: "checkmark.circle.fill")
                        .font(.system(.largeTitle))
                        .foregroundStyle(MeeshyColors.success)
                        .adaptiveSymbolBounce(value: viewModel.verificationSuccess)

                    Text(String(localized: "emailVerification.success", defaultValue: "Adresse confirmée ✓"))
                        .font(.system(.title2, design: .rounded).weight(.bold))
                        .foregroundStyle(theme.textPrimary)
                }
                // Checkmark décoratif + libellé fusionnés → VoiceOver annonce
                // « Email vérifié ! » en un seul élément.
                .accessibilityElement(children: .combine)
            }
            .transition(.opacity)
            // Overlay de succès plein écran : marqué modal pour que le focus
            // VoiceOver s'y déplace et que le contenu masqué en dessous soit ignoré.
            .accessibilityAddTraits(.isModal)
        }
    }
}
