import SwiftUI
import MeeshySDK
import MeeshyUI

/// Le champ du code à six chiffres, son erreur et le bouton « Vérifier » (#8035).
///
/// Partagé par les deux portes qui mènent au code : l'écran de vérification
/// (connexion sur une adresse inconnue) et l'étape « e-mail envoyé » de la
/// connexion par e-mail. Le code saisi part avec le mot de passe que le
/// modèle tient en mémoire, et la vérification ouvre la session.
struct EmailCodeEntry: View {
    @ObservedObject var viewModel: EmailVerificationViewModel
    /// « Rien reçu ? Regardez aussi dans vos spams… » sous le champ (#16937) :
    /// le code vient d'un e-mail. Un hôte qui pose déjà la ligne sous son
    /// annonce la tait ici.
    var showsSpamFolderHint = true
    @State private var code = ""
    @FocusState private var isFocused: Bool
    @Environment(\.scenePhase) private var scenePhase
    private var theme: ThemeManager { ThemeManager.shared }

    private var isCodeComplete: Bool { code.count == 6 }

    /// Ce qui relance la veille : le retour au premier plan, un jeton renouvelé.
    private struct ProofWatchKey: Equatable {
        let active: Bool
        let token: String?
    }

    var body: some View {
        VStack(spacing: MeeshySpacing.xl) {
            proofBanner
            codeField
            if showsSpamFolderHint {
                EmailSpamFolderHint()
            }
            errorView
            verifyButton
        }
        .meeshyMotion(.rise, value: viewModel.addressProvenElsewhere)
        // #8083 — au premier plan seulement : SwiftUI annule cette tâche au
        // démontage et à l'arrière-plan, la relance (lecture immédiate) au
        // retour. Aucune lecture ne survit à l'écran.
        .task(id: ProofWatchKey(active: scenePhase == .active, token: viewModel.pendingSessionToken)) {
            guard scenePhase == .active else { return }
            await viewModel.watchProof()
        }
    }

    // MARK: - Proof Banner (#8083)

    /// Le lien a été ouvert sur un autre appareil : l'adresse est confirmée,
    /// mais CE téléphone n'entre que par le code saisi ici (décision porteur).
    @ViewBuilder
    private var proofBanner: some View {
        if viewModel.addressProvenElsewhere {
            // La coche est dans le libellé (« Adresse confirmée ✓ ») : la
            // bannière ne la redit pas par une icône (#25800).
            HStack(alignment: .top, spacing: MeeshySpacing.smPlus) {
                VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
                    Text(String(localized: "emailVerification.success", defaultValue: "Adresse confirmée ✓"))
                        .font(.subheadline.weight(.semibold))
                        .foregroundStyle(theme.textPrimary)
                    Text(String(localized: "emailVerification.provenElsewhere.body", defaultValue: "Saisissez le code reçu pour vous connecter sur ce téléphone."))
                        .font(.footnote)
                        .foregroundStyle(theme.textSecondary)
                        .fixedSize(horizontal: false, vertical: true)
                }
                Spacer(minLength: 0)
            }
            .padding(MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.smPlus)
                    .fill(MeeshyColors.success.opacity(MeeshyOpacity.subtle))
            )
            .transition(.opacity.combined(with: .move(edge: .top)))
            .accessibilityElement(children: .combine)
            .accessibilityIdentifier("emailVerification.provenElsewhere")
        }
    }

    // MARK: - Code Field

    private var codeField: some View {
        TextField(
            String(localized: "emailVerification.codePlaceholder", defaultValue: "000000"),
            text: $code
        )
        .keyboardType(.numberPad)
        .textContentType(.oneTimeCode)
        .font(.system(.title, design: .monospaced).weight(.semibold))
        .multilineTextAlignment(.center)
        .padding(.vertical, MeeshySpacing.mdPlus)
        .padding(.horizontal, MeeshySpacing.xxl)
        .background(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .fill(theme.inputBackground)
        )
        .overlay(
            RoundedRectangle(cornerRadius: MeeshyRadius.md)
                .stroke(isCodeComplete ? MeeshyColors.indigo500 : theme.inputBorder, lineWidth: MeeshyBorder.emphasis)
        )
        .adaptiveOnChange(of: code) { _, newValue in
            let filtered = newValue.filter(\.isNumber)
            let limited = String(filtered.prefix(6))
            if limited != newValue {
                code = limited
                return
            }
            // Six chiffres saisis ou collés (auto-remplissage depuis Mail)
            // valent un « Vérifier » : le chemin nominal tient en un geste.
            if limited.count == 6, !viewModel.isVerifying, !viewModel.verificationSuccess {
                Task { await viewModel.verifyCode(limited) }
            }
        }
        .focused($isFocused)
        .onAppear(after: .milliseconds(300)) { isFocused = true }
        .disabled(viewModel.isVerifying || viewModel.verificationSuccess)
        // Sans label, VoiceOver lit le placeholder « 000000 » comme intitulé du
        // champ — inintelligible. On pose un label + un indice explicites.
        .accessibilityLabel(String(localized: "emailVerification.code.a11yLabel", defaultValue: "Code de vérification"))
        .accessibilityHint(String(localized: "emailVerification.code.a11yHint", defaultValue: "Entrez le code à 6 chiffres reçu par e-mail"))
    }

    // MARK: - Error View

    @ViewBuilder
    private var errorView: some View {
        if let errorMessage = viewModel.error {
            HStack(spacing: MeeshySpacing.sm) {
                Image(systemName: "exclamationmark.triangle.fill")
                    .font(.subheadline)
                Text(errorMessage)
                    .font(.subheadline.weight(.medium))
            }
            .foregroundStyle(MeeshyColors.error)
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.smPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                    .fill(MeeshyColors.error.opacity(MeeshyOpacity.subtle))
            )
            .transition(.opacity.combined(with: .move(edge: .top)))
            // Glyphe d'alerte décoratif + message fusionnés en un seul élément :
            // VoiceOver annonce le message d'erreur, pas le triangle isolé.
            .accessibilityElement(children: .combine)
        }
    }

    // MARK: - Verify Button

    /// L'atome ne pose aucune marge horizontale : son hôte fixe la colonne, et
    /// le champ et le bouton y ont la même largeur (#25800). Pendant la
    /// vérification, le bouton du kit garde son titre et dit « en cours ».
    private var verifyButton: some View {
        MeeshyButton(String(localized: "emailVerification.verifyButton", defaultValue: "Vérifier"),
                     kind: .primary, size: .s50, width: .fill, isPending: viewModel.isVerifying) {
            Task { await viewModel.verifyCode(code) }
        }
        .disabled(!isCodeComplete || viewModel.verificationSuccess)
        .accessibilityIdentifier("emailVerification.submit")
    }
}
