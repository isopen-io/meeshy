import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// L'inscription épurée (#23998) : téléphone, e-mail, « S'inscrire ».
///
/// Elle remplace un assistant de huit étapes (#5218), puis les phases vivantes
/// (#8288) ; la directive porteur du 2026-12-15 la réduit à ce qu'il faut
/// SAISIR, les détails vivant dans les conditions d'utilisation :
///
/// 1. le téléphone, dans un verre liquide qui ondule à la frappe
///    (`SignupView+Phone.swift`) — REQUIS (#9343) : rien ne le passe, son
///    refus se dit sous le champ ;
/// 2. l'adresse, qui paraît à un numéro plausible ;
/// 3. deux puces : `@pseudo` (l'identité déduite de l'adresse) et la langue de
///    lecture. On les touche pour modifier ; rien d'autre ne se lit au repos.
///    La puce d'identité déplie le nom affiché, le pseudo et le mot de passe
///    facultatif (`SignupView+Card.swift`), et s'ouvre d'elle-même quand un
///    refus les vise (pseudo pris) ;
/// 4. « S'inscrire » crée le compte et ouvre la session. La preuve de
///    l'adresse se fait APRÈS, par la carte e-mail de l'accueil et
///    l'invitation à valider (délai de grâce #8238).
///
/// AUCUNE note permanente sous un champ : seuls les refus s'y posent.
///
/// Le code à 6 chiffres ne paraît plus que pour le compte SANS session — la
/// revendication d'une adresse déjà utilisée (« Ce n'est pas moi », #8214) —,
/// qui n'entre que par lui. La loi des phases reste `SignupPhases`.
///
/// **Aucune attente ne précède la saisie ni ne la suit** : pas d'`asyncAfter`,
/// pas de `debounce`, pas de délai d'auto-focus.
struct SignupView: View {
    // Aucun `@EnvironmentObject` : l'écran ne lit pas `AuthManager` (il n'en
    // INJECTE un qu'à la feuille du lien de connexion, qui le déclare). Il passe
    // par `SignupRegistering`, ce qui est précisément ce qui rend sa suite
    // exécutable.
    @StateObject var viewModel = SignupViewModel()
    @ResolvedThemePalette var theme
    @Environment(\.dismiss) var dismiss
    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var userForcedReduceMotion

    /// Appelé dès que la session est appliquée — sans pause.
    var onComplete: (() -> Void)?
    /// Ramène à la connexion depuis le pied de page, avec l'adresse déjà tapée
    /// quand elle est complète (#8216) — l'hôte la préremplit.
    var onSwitchToLogin: ((_ email: String?) -> Void)?
    /// Une session TENUE est à ouvrir (#8059, #8288) — la carte l'a validée, ou
    /// « S'inscrire » entre sans code. L'hôte referme l'inscription et ouvre la
    /// session dans SON `onDismiss` : l'ouvrir plus tôt démonte l'écran qui
    /// présente l'inscription et la laisse orpheline. `nil` ⇒ ouverte aussitôt.
    var onVerified: ((@escaping ProvenSessionOpener) -> Void)?

    @FocusState var focusedField: SignupField?
    @State var isShowingLanguageSheet = false
    @State var isShowingCountryPicker = false
    /// La puce d'identité a été touchée : nom affiché, pseudo et mot de passe
    /// se déplient. Un refus qui les vise les déplie aussi, sans ce geste
    /// (`showsIdentityEditor`).
    @State var isIdentityEditorOpen = false
    @State var isShowingTerms = false
    @State var isShowingPrivacy = false
    @State var isShowingForgotPassword = false
    @State var provenSessionOpener: ProvenSessionOpener?
    /// L'instant où la carte a validé le compte — l'horloge du feu d'artifice.
    @State var celebrationStart = Date()

    /// Les états de l'écran sont `internal` pour ses extensions de phase
    /// (`SignupView+Phone.swift`, `SignupView+Card.swift`) : l'initialiseur est
    /// écrit à la main pour que les hôtes n'en voient que les trois rappels.
    init(
        onComplete: (() -> Void)? = nil,
        onSwitchToLogin: ((_ email: String?) -> Void)? = nil,
        onVerified: ((@escaping ProvenSessionOpener) -> Void)? = nil
    ) {
        self.onComplete = onComplete
        self.onSwitchToLogin = onSwitchToLogin
        self.onVerified = onVerified
    }

    var reducesMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: userForcedReduceMotion)
    }

    /// Une phase qui paraît : un ressort vif, ou un fondu sous « Réduire les
    /// animations ».
    private var phaseAnimation: Animation {
        reducesMotion ? .easeOut(duration: 0.2) : .spring(response: 0.42, dampingFraction: 0.8)
    }

    private var phaseTransition: AnyTransition {
        reducesMotion ? .opacity : .opacity.combined(with: .move(edge: .bottom)).combined(with: .scale(scale: 0.97))
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient
                .ignoresSafeArea()

            // La croix vit dans SA zone (#8080) : empilée au-dessus du
            // défilement, jamais en inset sans fond sous lequel le formulaire
            // glissait.
            VStack(spacing: 0) {
                closeBar
                ScrollView {
                    VStack(alignment: .leading, spacing: MeeshySpacing.xl) {
                        header
                        phoneField
                        if viewModel.progress.emailShown {
                            emailField
                                .transition(phaseTransition)
                        }
                        if viewModel.progress.cardShown {
                            accountSection
                                .transition(phaseTransition)
                        }
                        submitSection
                        switchToLoginRow
                    }
                    .animation(phaseAnimation, value: viewModel.progress)
                    .animation(phaseAnimation, value: viewModel.phase)
                    .animation(phaseAnimation, value: showsIdentityEditor)
                    .padding(.horizontal, MeeshySpacing.xl)
                    .padding(.top, MeeshySpacing.xxl)
                    .padding(.bottom, MeeshySpacing.xxxl)
                    .iPadFormWidth()
                    // Un toucher HORS des champs leur retire la main (#9362) — et
                    // le numéro quitté dit alors son refus (`notePhoneFieldLeft`).
                    // En FOND : les champs et les boutons gardent leurs touchers.
                    .background(
                        Color.clear
                            .contentShape(Rectangle())
                            .onTapGesture { focusedField = nil }
                            .accessibilityHidden(true)
                    )
                }
                // Le clavier suit le doigt et remonte si on relâche avant la fin —
                // le mécanisme système, jamais un `DragGesture.onEnded` maison
                .scrollDismissesKeyboard(.interactively)
            }
        }
        // LE COMPTE VALIDÉ (#8288) — le code juste d'une adresse revendiquée :
        // le feu d'artifice part de maintenant, et la réussite se sent et
        // s'entend.
        .adaptiveOnChange(of: viewModel.phase) { _, phase in
            guard phase == .verified else { return }
            celebrationStart = Date()
            focusedField = nil
            HapticFeedback.success()
            UIAccessibility.post(
                notification: .announcement,
                argument: String(localized: "auth.signup.card.verified", defaultValue: "Compte validé !", bundle: .main)
            )
        }
        .sheet(isPresented: $isShowingLanguageSheet) { languageSheet }
        .sheet(isPresented: $isShowingTerms) { TermsOfServiceView() }
        .sheet(isPresented: $isShowingPrivacy) { PrivacyPolicyView() }
        .sheet(isPresented: $isShowingForgotPassword) {
            MeeshyForgotPasswordView(prefilledEmail: viewModel.loginEmail ?? "")
        }
        // #8216 — le code et le lien sont PARTIS : l'attente de la connexion
        // par e-mail, la même machine, ouverte sur son écran d'attente.
        .sheet(item: $viewModel.signInLink, onDismiss: handOffProvenSession) { sent in
            MagicLinkView(onVerified: { provenSessionOpener = $0 }, alreadySent: sent)
                .environmentObject(AuthManager.shared)
        }
    }

    private func handOffProvenSession() {
        guard let open = provenSessionOpener else { return }
        provenSessionOpener = nil
        guard let onVerified else { return open() }
        onVerified(open)
    }

    // MARK: - Chrome

    private var closeBar: some View {
        HStack {
            Button {
                HapticFeedback.light()
                dismiss()
            } label: {
                Image(systemName: "xmark")
                    .font(MeeshyFont.relative(MeeshyFont.bodySize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .meeshyTapTarget()
            }
            .accessibilityLabel(String(localized: "common.close", defaultValue: "Fermer", bundle: .main))
            Spacer()
        }
        .padding(.horizontal, MeeshySpacing.md)
        .padding(.top, MeeshySpacing.sm)
    }

    private var header: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.sm) {
            Text(String(localized: "auth.signup.title", defaultValue: "Créer votre compte", bundle: .main))
                .font(MeeshyFont.relative(MeeshyFont.titleSize + 4, weight: .bold, design: .rounded))
                .foregroundColor(theme.textPrimary)
                .accessibilityAddTraits(.isHeader)
        }
    }

    // MARK: - Phase 2 — l'adresse

    /// Rien sous le champ au repos (#23998) : seul son refus s'y pose.
    private var emailField: some View {
        fieldBlock(
            field: .email,
            label: String(localized: "auth.signup.email.label", defaultValue: "Adresse e-mail", bundle: .main)
        ) {
            // `.emailAddress` fait aussi office d'IDENTIFIANT pour le trousseau.
            TextField(
                String(localized: "auth.signup.email.placeholder", defaultValue: "vous@exemple.com", bundle: .main),
                text: $viewModel.form.email
            )
            .textContentType(.emailAddress)
            .keyboardType(.emailAddress)
            .textInputAutocapitalization(.never)
            .autocorrectionDisabled()
            .submitLabel(.done)
            .focused($focusedField, equals: .email)
            .foregroundColor(theme.textPrimary)
        }
    }

    // MARK: - Phase 3 — les deux puces du compte (#23998)

    /// Ce qui suit l'adresse : au repos, deux puces et rien d'autre. Le compte
    /// SANS session (adresse revendiquée) y attend son code, dans la carte.
    @ViewBuilder
    private var accountSection: some View {
        switch viewModel.card {
        case .editing:
            VStack(alignment: .leading, spacing: MeeshySpacing.md) {
                if viewModel.showsEmailTakenActions {
                    emailTakenActions
                }
                accountChips
                if showsIdentityEditor {
                    identityEditor
                        .transition(phaseTransition)
                }
            }
        case .awaitingCode, .verified:
            identityCard
        }
    }

    /// L'édition de l'identité est dépliée : par le toucher de sa puce, ou
    /// parce qu'un refus la vise — elle ne se referme pas sur lui.
    var showsIdentityEditor: Bool {
        isIdentityEditorOpen || viewModel.identityNeedsAttention
    }

    private var accountChips: some View {
        ViewThatFits(in: .horizontal) {
            HStack(spacing: MeeshySpacing.sm) { identityChip; languageChip }
            VStack(alignment: .leading, spacing: MeeshySpacing.sm) { identityChip; languageChip }
        }
    }

    /// `@pseudo` — l'identité DÉDUITE de l'adresse, montrée telle qu'elle
    /// partira. La toucher déplie le nom affiché, le pseudo et le mot de passe.
    private var identityChip: some View {
        Button {
            HapticFeedback.light()
            withAnimation(phaseAnimation) { isIdentityEditorOpen.toggle() }
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                Text(verbatim: identityChipTitle)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
                Image(systemName: showsIdentityEditor ? "chevron.up" : "chevron.down")
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .background(Capsule().fill(theme.inputBackground))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(identityChipAccessibilityLabel)
        .accessibilityHint(String(localized: "auth.signup.identity.chip.hint", defaultValue: "Modifier le nom affiché, le pseudo et le mot de passe", bundle: .main))
        .accessibilityIdentifier("auth.signup.identity.chip")
    }

    private var identityChipTitle: String {
        let pseudo = viewModel.form.effectiveUsername
        return pseudo.isEmpty ? identityChipName : "@\(pseudo)"
    }

    private var identityChipName: String {
        String(localized: "auth.signup.identity.username", defaultValue: "Pseudo", bundle: .main)
    }

    private var identityChipAccessibilityLabel: String {
        let pseudo = viewModel.form.effectiveUsername
        return pseudo.isEmpty ? identityChipName : "\(identityChipName) @\(pseudo)"
    }

    /// La langue de lecture — le Prisme, en une puce : le drapeau et le nom de
    /// la langue. VoiceOver lit la phrase entière et l'état sélectionné.
    private var languageChip: some View {
        Button {
            HapticFeedback.light()
            isShowingLanguageSheet = true
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                Text(viewModel.form.systemLanguageFlag)
                    .accessibilityHidden(true)
                Text(verbatim: viewModel.form.systemLanguageNativeName)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                    .foregroundStyle(theme.textPrimary)
                    .lineLimit(1)
                Image(systemName: "chevron.down")
                    .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .semibold))
                    .foregroundStyle(theme.textMuted)
                    .accessibilityHidden(true)
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(minHeight: MeeshyControlSize.tapTarget)
            .background(Capsule().fill(theme.inputBackground))
        }
        .buttonStyle(.plain)
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(languageChipTitle)
        .accessibilityHint(String(localized: "auth.signup.language.hint", defaultValue: "Changer la langue de lecture", bundle: .main))
        .accessibilityAddTraits(.isSelected)
        .accessibilityIdentifier("auth.signup.language.chip")
    }

    private var languageChipTitle: String {
        String(
            format: String(localized: "auth.signup.language.chip", defaultValue: "Vous lirez Meeshy en %@", bundle: .main),
            viewModel.form.systemLanguageNativeName
        )
    }

    private var languageSheet: some View {
        NavigationStack {
            ScrollView {
                LanguageSelector(
                    title: String(localized: "auth.signup.language.selector", defaultValue: "Langue de lecture", bundle: .main),
                    selectedId: $viewModel.form.systemLanguage
                )
                .padding(MeeshySpacing.xl)
            }
            .background(theme.backgroundSecondary.ignoresSafeArea())
            .navigationTitle(String(localized: "auth.signup.language.selector", defaultValue: "Langue de lecture", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .confirmationAction) {
                    Button(String(localized: "common.done", defaultValue: "Terminé", bundle: .main)) {
                        isShowingLanguageSheet = false
                    }
                }
            }
        }
    }

    // MARK: - « S'inscrire », puis « Parler aux autres »

    private var submitSection: some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.md) {
            if let banner = viewModel.bannerError {
                HStack(alignment: .top, spacing: MeeshySpacing.sm) {
                    Image(systemName: "exclamationmark.triangle.fill")
                        .foregroundStyle(MeeshyColors.error)
                        .accessibilityHidden(true)
                    Text(banner)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
                        .foregroundStyle(MeeshyColors.error)
                        .fixedSize(horizontal: false, vertical: true)
                }
                .padding(MeeshySpacing.md)
                .frame(maxWidth: .infinity, alignment: .leading)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                        .fill(MeeshyColors.error.opacity(MeeshyOpacity.light))
                )
                .accessibilityElement(children: .combine)
            }

            Button(action: attemptPrimary) {
                ZStack {
                    RoundedRectangle(cornerRadius: MeeshyRadius.md)
                        .fill(MeeshyColors.brandGradient)
                        .frame(minHeight: MeeshyControlSize.buttonHeight)

                    if viewModel.isSubmitting {
                        ProgressView().tint(.white)
                    } else {
                        Text(primaryTitle)
                            .font(MeeshyFont.relative(MeeshyFont.headlineSize, weight: .bold))
                            .foregroundStyle(Color.white)
                    }
                }
            }
            // INACTIF à l'œil, jamais sourd au doigt (#9362) : le toucher dit
            // pourquoi (`explainInactivePrimary`) au lieu de ne rien faire.
            .opacity(isPrimaryEnabled ? 1 : 0.6)
            .bounceOnTap()
            .accessibilityLabel(primaryTitle)
            .accessibilityHint(viewModel.inactivePrimaryReason ?? "")
            .accessibilityValue(viewModel.isSubmitting
                                ? String(localized: "auth.signup.submit.inProgress", defaultValue: "Création en cours", bundle: .main)
                                : "")
            .accessibilityIdentifier("auth.signup.primary")

            legalNotice
        }
    }

    private var isPrimaryEnabled: Bool {
        switch viewModel.primaryAction {
        case .talk: return true
        case .signUp(let enabled): return enabled
        }
    }

    private var primaryTitle: String {
        switch viewModel.primaryAction {
        case .talk:
            return String(localized: "auth.signup.talk", defaultValue: "Parler aux autres", bundle: .main)
        case .signUp:
            return String(localized: "auth.signup.submit", defaultValue: "S’inscrire", bundle: .main)
        }
    }

    private var legalNotice: some View {
        Text(legalSentence)
            .font(MeeshyFont.relative(MeeshyFont.footnoteSize))
            .foregroundStyle(theme.textMuted)
            .tint(MeeshyColors.indigo500)
            .fixedSize(horizontal: false, vertical: true)
            .environment(\.openURL, OpenURLAction { url in
                guard let link = SignupLegalLink(url: url) else { return .systemAction }
                switch link {
                case .terms: isShowingTerms = true
                case .privacy: isShowingPrivacy = true
                }
                return .handled
            })
            .accessibilityAction(named: Text(legalTerms)) { isShowingTerms = true }
            .accessibilityAction(named: Text(legalPrivacy)) { isShowingPrivacy = true }
    }

    private var legalTerms: String {
        String(localized: "auth.signup.legal.terms", defaultValue: "conditions d'utilisation", bundle: .main)
    }

    private var legalPrivacy: String {
        String(localized: "auth.signup.legal.privacy", defaultValue: "politique de confidentialité", bundle: .main)
    }

    private var legalSentence: AttributedString {
        SignupLegalNotice.attributed(
            format: String(localized: "auth.signup.legal.consent", defaultValue: "En continuant, vous acceptez les %1$@ et la %2$@.", bundle: .main),
            terms: legalTerms,
            privacy: legalPrivacy
        )
    }

    private var switchToLoginRow: some View {
        Button {
            HapticFeedback.light()
            onSwitchToLogin?(viewModel.loginEmail)
        } label: {
            HStack(spacing: MeeshySpacing.xs) {
                Text(String(localized: "auth.signup.haveAccount", defaultValue: "Déjà un compte ?", bundle: .main))
                    .foregroundStyle(theme.textMuted)
                Text(String(localized: "auth.signup.signIn", defaultValue: "Se connecter", bundle: .main))
                    .foregroundStyle(MeeshyColors.indigo500)
            }
            .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
            .frame(maxWidth: .infinity, minHeight: 44)
        }
        .accessibilityLabel(String(localized: "auth.signup.signIn", defaultValue: "Se connecter", bundle: .main))
    }

    // MARK: - Action

    /// Le bouton principal : « S'inscrire » crée le compte et ouvre la session
    /// — sans code, le délai de grâce le permet (#8238). « Parler aux autres »
    /// ne paraît qu'au compte SANS session dont le code vient d'être validé.
    func attemptPrimary() {
        switch viewModel.primaryAction {
        case .talk:
            enterWithCreatedAccount()
        case .signUp(let enabled):
            guard enabled else { return explainInactivePrimary() }
            if case .awaitingCode = viewModel.card { return enterWithCreatedAccount() }
            attemptSubmit()
        }
    }

    /// Le motif paraît sous le champ refusé, qui reprend la main. Un motif DÉJÀ
    /// affiché ne change pas : VoiceOver le relit ici, sinon le toucher
    /// resterait muet pour lui (l'annonce du champ ne part qu'à l'apparition).
    private func explainInactivePrimary() {
        let alreadySaid = viewModel.error(for: .phoneNumber)
        guard let field = viewModel.explainInactivePrimary() else { return }
        HapticFeedback.error()
        focusedField = field
        guard let alreadySaid else { return }
        UIAccessibility.post(notification: .announcement, argument: alreadySaid)
    }

    /// Le compte existe : sa session TENUE s'ouvre, IMMÉDIATEMENT — sans pause.
    private func enterWithCreatedAccount() {
        guard let open = viewModel.sessionOpener() else { return }
        focusedField = nil
        guard let onVerified else {
            open()
            onComplete?()
            return dismiss()
        }
        onVerified(open)
    }

    private func attemptSubmit() {
        guard viewModel.canSubmit else { return }
        focusedField = nil
        Task {
            switch await viewModel.requestSubmit() {
            case .created: land(created: true)
            case .rejected: land(created: false)
            }
        }
    }

    private func land(created: Bool) {
        guard created else {
            HapticFeedback.error()
            return
        }
        HapticFeedback.success()
        // Un compte qui attend son code l'attend DANS la carte (#8288).
        if case .awaitingCode = viewModel.card { return }
        // IMMÉDIATEMENT : une pause posée sur un succès est une lenteur, donc
        // un bug (CLAUDE.md § roadmap).
        onComplete?()
        dismiss()
    }

    // MARK: - Composition d'un champ

    func fieldBlock<Content: View>(
        field: SignupField,
        label: String,
        labelsContent: Bool = true,
        @ViewBuilder content: () -> Content
    ) -> some View {
        VStack(alignment: .leading, spacing: MeeshySpacing.xs) {
            Text(label)
                .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: .medium))
                .foregroundStyle(theme.textMuted)

            HStack(spacing: 0) {
                // Un contenu qui porte plusieurs éléments (le champ de mot de
                // passe et son œil, #8054) se libelle lui-même.
                content()
                    .modifier(FieldBlockAccessibility(label: label, applies: labelsContent))
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .frame(minHeight: 48)
            .background(inputSurface(isFocused: focusedField == field))

            errorRow(for: field)
        }
    }

    /// Le refus se pose SOUS son champ, en `.footnote`, et VoiceOver le lit
    /// comme un texte à part entière — un message d'erreur muet ne corrige rien.
    @ViewBuilder
    func errorRow(for field: SignupField) -> some View {
        if let message = viewModel.error(for: field) {
            Text(message)
                .font(.footnote)
                .foregroundColor(MeeshyColors.error)
                .fixedSize(horizontal: false, vertical: true)
                .accessibilityLabel(message)
        }
    }

    func inputSurface(isFocused: Bool) -> some View {
        RoundedRectangle(cornerRadius: MeeshyRadius.md)
            .fill(theme.inputBackground)
            .overlay(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .stroke(
                        isFocused ? MeeshyColors.indigo500.opacity(0.6) : theme.inputBorder.opacity(MeeshyOpacity.medium),
                        lineWidth: 1
                    )
            )
    }
}

private struct FieldBlockAccessibility: ViewModifier {
    let label: String
    let applies: Bool

    @ViewBuilder
    func body(content: Content) -> some View {
        if applies {
            content.accessibilityLabel(label)
        } else {
            content
        }
    }
}
