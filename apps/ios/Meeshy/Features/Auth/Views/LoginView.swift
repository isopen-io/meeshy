import SwiftUI
import Combine
import MeeshySDK
import MeeshyUI

/// #8287, #17050 — le choix du serveur existe au simulateur et dans toute build
/// Debug, y compris sur un vrai iPhone. La décision se prend à la COMPILATION :
/// un binaire Release ne contient pas la branche.
enum LoginServerPicker {
    static var isAvailable: Bool {
        #if targetEnvironment(simulator) || DEBUG
        return true
        #else
        return false
        #endif
    }
}

struct LoginView: View {
    @State var delayed = DelayedActions()
    @EnvironmentObject var authManager: AuthManager
    @Environment(\.colorScheme) private var colorScheme
    var theme: ThemePalette { ThemePalette(colorScheme: colorScheme) }

    // Normal login form state
    @State var username = ""
    @State private var password = ""

    // Account picker state
    @State var selectedAccount: SavedAccount? = nil
    @State var accountPassword = ""
    @State var showNormalLogin = false
    /// #8286 — « Rester connecté sur cet appareil », proposée au compte
    /// SUPPLÉMENTAIRE seulement (`AuthManager.offersKeepSignedIn`).
    @State var keepSignedIn = true

    // UI state
    @State private var glowPulse = false
    @State private var showError = false
    @State private var showRegister = false
    @State private var showForgotPassword = false
    /// Le code et le lien PARTIS vers l'adresse saisie (#23997) : l'attente de
    /// la connexion par e-mail s'ouvre sur eux, sans écran de saisie de plus.
    @State private var sentEmailCode: SentEmailCode?
    @State private var isRequestingEmailCode = false
    /// Le refus d'une porte — identifiant sans mot de passe qui n'est pas une
    /// adresse, ou envoi du code impossible — dit SOUS les champs.
    @State private var doorError: String?
    /// « Mot de passe oublié ? » ne paraît qu'après un mot de passe refusé.
    @State private var passwordWasRefused = false
    /// Compte verrouillé ou sans mot de passe (#25978, #25979) : dit depuis
    /// le catalogue, jamais par la phrase brute de la passerelle.
    @State private var loginRefusal: LoginRefusal?
    @State private var twoFactorCode = ""
    /// Adresse inconnue à la connexion (#8035) : l'écran du code, avec le mot
    /// de passe tapé tenu en mémoire jusqu'à sa fermeture — jamais persisté.
    @State private var codeEntry: CodeEntryContext?
    /// Le point UNIQUE où une session prouvée s'ouvre (#8059, #8076) : jamais
    /// pendant qu'une présentation d'accès est là — ouvrir la session démonte
    /// cet écran, et sa feuille resterait orpheline, figée, « Fermer » inerte.
    /// Code, lien reçu par e-mail, inscription : la session attend le
    /// `onDismiss` de la présentation.
    private let sessionGate = SessionOpeningGate.shared
    private let linkRequester: any SignInLinkRequesting = AuthServiceSignInLinkRequester.shared

    /// Une porte d'accès est-elle présentée par cet écran ?
    private var hasAccessPresentation: Bool {
        codeEntry != nil || sentEmailCode != nil || showRegister || showForgotPassword
    }

    private struct CodeEntryContext: Identifiable {
        let pending: PendingEmailVerification
        let password: String
        var id: String { pending.email }
    }

    // Environment selector
    @State private var selectedEnv: MeeshyConfig.ServerEnvironment = MeeshyConfig.shared.selectedEnvironment
    @State private var customHost: String = MeeshyConfig.shared.customHost
    @State private var showCustomInput = false

    @FocusState var focusedField: Field?

    @Environment(\.accessibilityReduceMotion) private var systemReduceMotion
    @Environment(\.meeshyForceReduceMotion) private var forcedReduceMotion
    var reduceMotion: Bool {
        MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)
    }

    enum Field { case username, password, accountPassword, customHost, twoFactorCode }

    private var isDark: Bool { theme.mode.isDark }
    private var showPicker: Bool { !authManager.savedAccounts.isEmpty && !showNormalLogin }

    // On simulator only: prefill test credentials
    static let isSimulator = ProcessInfo.processInfo.environment["SIMULATOR_DEVICE_NAME"] != nil

    /// Optional DX hook: when running Debug builds, the dev can populate the
    /// Xcode scheme env with `DEBUG_AUTOFILL_USERNAME` / `DEBUG_AUTOFILL_PASSWORD`
    /// to skip the login form. The values are read at runtime — they NEVER
    /// ship inside the Release binary because the whole branch is gated by
    /// `#if DEBUG`.
    private static var debugAutofillUsername: String? {
        #if DEBUG
        return ProcessInfo.processInfo.environment["DEBUG_AUTOFILL_USERNAME"]
        #else
        return nil
        #endif
    }
    static var debugAutofillPassword: String? {
        #if DEBUG
        return ProcessInfo.processInfo.environment["DEBUG_AUTOFILL_PASSWORD"]
        #else
        return nil
        #endif
    }

    init() {
        if Self.isSimulator, let user = Self.debugAutofillUsername {
            _username = State(initialValue: user)
        }
        if Self.isSimulator, let pwd = Self.debugAutofillPassword {
            _password = State(initialValue: pwd)
        }
    }

    var body: some View {
        ZStack {
            theme.backgroundGradient
                .ignoresSafeArea()

            ForEach(Array(theme.ambientOrbs.enumerated()), id: \.offset) { index, orb in
                Circle()
                    .fill(Color(hex: orb.color).opacity(orb.opacity))
                    .frame(width: orb.size, height: orb.size)
                    .blur(radius: orb.size * 0.2)
                    .offset(x: orb.offset.x, y: orb.offset.y)
                    .scaleEffect(glowPulse ? 1.3 - CGFloat(index) * 0.05 : 0.8 + CGFloat(index) * 0.05)
            }
            .accessibilityHidden(true)

            VStack(spacing: 0) {
                Spacer()

                brandHeader
                    .padding(.bottom, MeeshySpacing.xxxl + MeeshySpacing.lg)
                    .meeshyCascade(rank: 0)

                Group {
                    if authManager.requires2FA {
                        twoFactorSection
                    } else if showPicker {
                        accountPickerSection
                    } else {
                        normalLoginSection
                    }
                }
                .meeshyCascade(rank: 1)

                Spacer()

                Button { showRegister = true } label: {
                    Text(String(localized: "auth.login.create_account", bundle: .main))
                        .foregroundStyle(
                            LinearGradient(
                                colors: [MeeshyColors.purple700, MeeshyColors.purple600],
                                startPoint: .leading,
                                endPoint: .trailing
                            )
                        )
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .semibold))
                        .frame(minHeight: MeeshyControlSize.tapTarget)
                }
                .bounceOnTap(scale: 0.94)
                .accessibilityLabel(String(localized: "auth.login.create_account", bundle: .main))
                .padding(.top, MeeshySpacing.xl)
                .padding(.bottom, MeeshySpacing.lg)
                .meeshyCascade(rank: 2)

                // Sélecteur d'environnement (Production/Staging/Localhost/Custom +
                // « Connecté à … ») : au SIMULATEUR seulement, décidé à la
                // compilation (#8287) — jamais dans un binaire d'appareil.
                if LoginServerPicker.isAvailable {
                    environmentSelector
                        .padding(.bottom, MeeshySpacing.md)
                        .meeshyCascade(rank: 3)
                }

                // Signature de marque partagée avec le splash (BrandSignature) :
                // « Meeshy <version> · <build> » + « by services.ceo » (lien vers la
                // plateforme, #10096) + logo.
                BrandSignature()
                    .padding(.top, MeeshySpacing.md)
                    .meeshyCascade(rank: 3)

                // 3e spacer (avec ceux du haut et du milieu) : remonte l'ensemble de
                // la page et décolle la signature du bord bas.
                Spacer()
            }
            // La colonne se borne ICI, pas chez l'hôte (#6644) : posée par
            // `MeeshyApp` autour de l'écran entier, la borne rétrécissait aussi
            // le fond et les halos à 600 pt, et `LoginView` montée seule — la
            // seule façon de mesurer son étape 2FA — s'étirait sur l'iPad.
            .meeshyCascadeFace()
            .iPadFormWidth()
        }
        .sheet(isPresented: $showForgotPassword, onDismiss: accessPresentationDismissed) {
            MeeshyForgotPasswordView(prefilledEmail: prefillableEmail)
                .feedbackToastOverlay()
        }
        .sheet(item: $codeEntry, onDismiss: accessPresentationDismissed) { entry in
            EmailVerificationView(
                email: entry.pending.email,
                password: entry.password,
                accountCreated: entry.pending.accountCreated,
                pendingSessionToken: entry.pending.pendingSessionToken,
                onVerified: { sessionGate.openWhenDismissed($0) }
            )
            .feedbackToastOverlay()
        }
        .sheet(item: $sentEmailCode, onDismiss: accessPresentationDismissed) { sent in
            MagicLinkView(onVerified: { sessionGate.openWhenDismissed($0) }, alreadySent: sent)
                .environmentObject(authManager)
                .feedbackToastOverlay()
        }
        .fullScreenCover(isPresented: $showRegister, onDismiss: accessPresentationDismissed) {
            // #5218 — UN écran remplace l'assistant en huit étapes. `onComplete`
            // se contente de refermer : la session est déjà appliquée par
            // `AuthManager.registerThrowing`, et `MeeshyApp` bascule sur
            // `AdaptiveRootView` à l'instant où `isAuthenticated` passe.
            SignupView(
                onComplete: { showRegister = false },
                onSwitchToLogin: { email in
                    adoptSignupEmail(email)
                    showRegister = false
                },
                onVerified: { opener in
                    sessionGate.openWhenDismissed(opener)
                    showRegister = false
                }
            )
            .feedbackToastOverlay()
        }
        .adaptiveOnChange(of: hasAccessPresentation) { _, presenting in
            if presenting { sessionGate.presentationBegan() }
        }
        // Un lien reçu par e-mail a prouvé une session pendant qu'une porte
        // d'accès est affichée (#8076) : la refermer, la session s'ouvrira
        // dans son `onDismiss`.
        .onReceive(sessionGate.$dismissalRequested.filter { $0 }) { _ in
            codeEntry = nil
            sentEmailCode = nil
            showRegister = false
            showForgotPassword = false
        }
        .onAppear {
            if !hasAccessPresentation { sessionGate.presentationEnded() }
            // L'accueil referme l'inscription AVANT que cet écran n'existe
            // (#8216) : l'adresse qu'on y avait tapée l'attend ici.
            adoptSignupEmail(LoginEmailHandoff.shared.take())
            adoptAccountIntent(LoginAccountHandoff.shared.take())
        }
        // « Créer un compte » depuis une invitation (#7795) ouvre l'inscription ;
        // « Se connecter » n'a rien à ouvrir de plus que cet écran même.
        .onReceive(DeepLinkRouter.shared.$requestedAccountEntry.compactMap { $0 }) { entry in
            DeepLinkRouter.shared.requestedAccountEntry = nil
            if entry == .signUp { showRegister = true }
        }
        .onAppear {
            // Halo décoratif, la boucle d'ambiance de K26 (`float`, 9 s) : sous
            // « Réduire les animations » elle n'a pas de valeur de repos à
            // rejoindre, elle ne démarre pas. L'arrivée des blocs, elle, est la
            // cascade de la face (`meeshyCascadeFace`).
            guard let loop = MeeshyMotion.loopAnimation(.float, isRunning: true, reduce: reduceMotion) else { return }
            withAnimation(loop) { glowPulse = true }
        }
        .onDisappear {
            withTransaction(Transaction(animation: nil)) {
                glowPulse = false
            }
        }
        .adaptiveOnChange(of: authManager.errorMessage) { _, newValue in
            // #26115 — un mot de passe ou un code refusé se dit dans la pilule du haut.
            if let newValue { FeedbackToastManager.shared.showNotice(newValue) }
        }
        .onTapGesture { focusedField = nil }
    }

    // MARK: - Adresse venue de l'inscription (#8216)

    /// L'identifiant tapé, quand c'est une ADRESSE : le mot de passe oublié
    /// la reçoit au lieu d'un champ vide.
    private var prefillableEmail: String {
        SignupForm.isEmailValid(username) ? username.trimmingCharacters(in: .whitespacesAndNewlines) : ""
    }

    /// L'inscription bascule vers la connexion avec l'adresse qu'on venait de
    /// taper : elle devient l'identifiant, sur le formulaire qui la montre.
    private func adoptSignupEmail(_ email: String?) {
        guard let email, !email.isEmpty else { return }
        username = email
        showNormalLogin = true
    }

    /// « Changer de compte » a quitté le compte actuel pour en ouvrir un
    /// autre (#8286) : son formulaire attend ici, sans passer par le sélecteur.
    private func adoptAccountIntent(_ intent: LoginAccountHandoff.Intent?) {
        switch intent {
        case .addAccount:
            showNormalLogin = true
        case .account(let id):
            if let account = authManager.savedAccounts.first(where: { $0.id == id }) { select(account) }
        case nil:
            break
        }
    }

    // MARK: - Brand Header

    private var brandHeader: some View {
        HStack(spacing: MeeshySpacing.md) {
            AnimatedLogoView(
                color: isDark ? .white : MeeshyColors.indigo950,
                lineWidth: 6,
                continuous: false
            )
            .frame(width: 56, height: 56)
            .accessibilityHidden(true)

            Text(verbatim: "Meeshy")
                .font(MeeshyFont.relative(MeeshyFont.largeTitleSize + 6, weight: .bold, design: .rounded))
                .foregroundStyle(
                    LinearGradient(
                        colors: [MeeshyColors.purple700, MeeshyColors.purple600, MeeshyColors.purple500],
                        startPoint: .leading,
                        endPoint: .trailing
                    )
                )
                .shadow(color: MeeshyColors.purple700.opacity(isDark ? 0.5 : 0.25), radius: MeeshyShadow.strong.radius, x: 0, y: MeeshyShadow.medium.y)
                .lineLimit(1)
                .minimumScaleFactor(0.6)
                .accessibilityAddTraits(.isHeader)
        }
    }

    // MARK: - Normal Login Section

    private var normalLoginSection: some View {
        VStack(spacing: MeeshySpacing.xl) {
            if showNormalLogin && !authManager.savedAccounts.isEmpty {
                // Le retour vers les comptes enregistrés : le même disque de
                // verre, au même coin, que le retour du compte choisi (#25800).
                HStack {
                    loginBackButton(label: String(localized: "auth.login.saved_accounts", bundle: .main)) {
                        showNormalLogin = false
                    }
                    Spacer()
                }
            }

            // Identifiant : e-mail, téléphone ou pseudo (#23997)
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: "person.fill")
                    .foregroundStyle(MeeshyColors.purple600.opacity(0.7))
                    .frame(width: MeeshySpacing.xl)
                    .accessibilityHidden(true)
                TextField(identifierPlaceholder, text: $username)
                    .textContentType(.username)
                    .keyboardType(.emailAddress)
                    .textInputAutocapitalization(.never)
                    .autocorrectionDisabled()
                    .focused($focusedField, equals: .username)
                    .foregroundStyle(theme.textPrimary)
                    .submitLabel(.next)
                    .onSubmit { focusedField = .password }
                    .accessibilityLabel(identifierPlaceholder)
                    .accessibilityIdentifier("auth.login.identifier")
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(theme.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.md)
                            .stroke(
                                focusedField == .username
                                    ? MeeshyColors.purple600.opacity(0.6)
                                    : theme.inputBorder.opacity(0.3),
                                lineWidth: 1
                            )
                    )
            )
            .bounceOnFocus(focusedField == .username)

            // Mot de passe — FACULTATIF : vide, une adresse reçoit un code.
            HStack(spacing: MeeshySpacing.md) {
                Image(systemName: "lock.fill")
                    .foregroundStyle(MeeshyColors.purple600.opacity(0.7))
                    .frame(width: MeeshySpacing.xl)
                    .accessibilityHidden(true)
                MeeshyPasswordField(
                    String(localized: "auth.password.placeholder", bundle: .main),
                    text: $password,
                    role: .current,
                    focus: $focusedField,
                    equals: .password,
                    eyeColor: theme.textMuted
                )
                .foregroundColor(theme.textPrimary)
                .submitLabel(.go)
                .onSubmit { attemptContinue() }
            }
            .padding(.horizontal, MeeshySpacing.lg)
            .padding(.vertical, MeeshySpacing.mdPlus)
            .background(
                RoundedRectangle(cornerRadius: MeeshyRadius.md)
                    .fill(theme.inputBackground)
                    .overlay(
                        RoundedRectangle(cornerRadius: MeeshyRadius.md)
                            .stroke(
                                focusedField == .password
                                    ? MeeshyColors.purple600.opacity(0.6)
                                    : theme.inputBorder.opacity(0.3),
                                lineWidth: 1
                            )
                    )
            )
            .bounceOnFocus(focusedField == .password)

            keepSignedInToggle

            errorRow

            doorErrorRow

            loginButton(
                title: continueTitle,
                isBusy: isRequestingEmailCode,
                action: attemptContinue,
                disabled: !LoginDoor.canContinue(identifier: username, password: password)
            )

            // « Mot de passe oublié ? » ne paraît qu'APRÈS un mot de passe
            // refusé (#23997) : au repos, l'écran tient en deux champs et un
            // bouton.
            if passwordWasRefused {
                Button { showForgotPassword = true } label: {
                    Text(String(localized: "auth.login.forgot_password", bundle: .main))
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                        .foregroundStyle(theme.textMuted)
                        .frame(minHeight: MeeshyControlSize.tapTarget)
                }
                .bounceOnTap(scale: 0.94)
                .accessibilityLabel(String(localized: "auth.login.forgot_password.label", bundle: .main))
                .accessibilityIdentifier("auth.login.forgot_password")
                .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
        .padding(.horizontal, MeeshySpacing.xxxl)
    }

    /// Le bouton dit la porte qu'il ouvre (#25911).
    private var continueTitle: String {
        switch LoginDoor.resolve(identifier: username, password: password) {
        case .emailCode:
            return String(localized: "auth.login.sendEmailLink", defaultValue: "Envoyer un lien de connexion par e-mail", bundle: .main)
        case .password, .needsPasswordOrEmail:
            return String(localized: "auth.login.continue", defaultValue: "Me connecter", bundle: .main)
        }
    }

    private var identifierPlaceholder: String {
        String(localized: "auth.login.identifier.placeholder", defaultValue: "E-mail, téléphone ou pseudo", bundle: .main)
    }

    /// Le refus de la porte, sous les champs — annoncé à VoiceOver quand il
    /// paraît (`refuseDoor`).
    @ViewBuilder
    private var doorErrorRow: some View {
        if let doorError {
            Text(doorError)
                .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                .foregroundStyle(MeeshyColors.error)
                .multilineTextAlignment(.center)
                .fixedSize(horizontal: false, vertical: true)
                .transition(.opacity.combined(with: .move(edge: .top)))
                .accessibilityIdentifier("auth.login.door.error")
        }
    }

    // MARK: - Reusable subviews

    /// Le refus qui GUIDE (compte sans mot de passe, compte fermé) reste sous les champs, le temps d'être suivi.
    var errorRow: some View {
        Group {
            if showError, let error = loginRefusal.map({ LoginRefusalText.message(for: $0) }) {
                Text(error)
                    .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium))
                    .foregroundStyle(MeeshyColors.error)
                    .multilineTextAlignment(.center)
                    .transition(.opacity.combined(with: .move(edge: .top)))
            }
        }
    }

    /// L'action principale de la connexion, dans ses trois états (formulaire,
    /// compte choisi, code 2FA) : le bouton du kit, plein, de la largeur de la
    /// colonne. Pendant l'envoi il garde son titre et dit « en cours » (#25800).
    func loginButton(
        title: String = String(localized: "auth.login.submit", bundle: .main),
        isBusy: Bool = false,
        action: @escaping () -> Void,
        disabled: Bool
    ) -> some View {
        MeeshyButton(title, kind: .primary, size: .s50, width: .fill,
                     isPending: authManager.isLoading || isBusy, action: action)
            .disabled(disabled)
            .padding(.top, MeeshySpacing.lg)
            .accessibilityIdentifier("auth.login.submit")
    }

    /// Le retour de la connexion — vers la liste des comptes, ou du compte
    /// choisi vers la liste : UN disque de verre de 36 pt, au coin haut-leading
    /// de la colonne dans les deux états. La cible tactile déborde le disque.
    func loginBackButton(label: String, perform: @escaping () -> Void) -> some View {
        MeeshyGlassButton(systemImage: "chevron.backward", label: label, size: .s36, tone: .theme) {
            meeshyWithMotion(.travel, reduceMotion: reduceMotion, perform)
        }
    }

    func accountAvatar(_ account: SavedAccount, size: CGFloat) -> some View {
        MeeshyAvatar(
            name: account.shortName,
            context: .custom(size),
            kind: .user,
            avatarURL: account.avatarURL,
            enablePulse: false
        )
    }

    // MARK: - Environment Selector

    private var environmentSelector: some View {
        VStack(spacing: MeeshySpacing.sm) {
            HStack(spacing: MeeshySpacing.sm) {
                ForEach(MeeshyConfig.ServerEnvironment.allCases, id: \.rawValue) { env in
                    Button {
                        meeshyWithMotion(.morph, reduceMotion: reduceMotion) {
                            selectedEnv = env
                            showCustomInput = env == .custom
                        }
                        if env != .custom {
                            MeeshyConfig.shared.applyEnvironment(env)
                        }
                    } label: {
                        Text(env.label)
                        .font(MeeshyFont.relative(MeeshyFont.footnoteSize, weight: selectedEnv == env ? .bold : .medium))
                            .foregroundColor(selectedEnv == env ? .white : theme.textMuted)
                        .padding(.horizontal, MeeshySpacing.smPlus)
                        .padding(.vertical, MeeshySpacing.xs + 1)
                            .background(
                                Capsule().fill(
                                    selectedEnv == env
                                        ? AnyShapeStyle(MeeshyColors.brandGradient)
                                        : AnyShapeStyle(theme.inputBackground)
                                )
                            )
                    }
                    .bounceOnTap(scale: 0.92)
                }
            }

            if showCustomInput || selectedEnv == .custom {
                HStack(spacing: MeeshySpacing.sm) {
                    TextField("gate.example.com", text: $customHost)
                        .font(MeeshyFont.relative(MeeshyFont.subheadSize, weight: .medium, design: .monospaced))
                        .textInputAutocapitalization(.never)
                        .autocorrectionDisabled()
                        .focused($focusedField, equals: .customHost)
                        .foregroundStyle(theme.textPrimary)
                        .submitLabel(.done)
                        .onSubmit { applyCustomHost() }

                    Button {
                        applyCustomHost()
                    } label: {
                        Image(systemName: "checkmark.circle.fill")
                            .foregroundStyle(MeeshyColors.brandGradient)
                            .font(MeeshyFont.relative(MeeshyFont.headlineSize + 1, weight: .semibold))
                            .meeshyTapTarget()
                    }
                    .disabled(customHost.trimmingCharacters(in: .whitespaces).isEmpty)
                    .bounceOnTap(scale: 0.90)
                    .accessibilityLabel(String(localized: "common.confirm", defaultValue: "Confirmer", bundle: .main))
                }
                .padding(.horizontal, MeeshySpacing.md)
                .padding(.vertical, MeeshySpacing.sm)
                .background(
                    RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                        .fill(theme.inputBackground)
                        .overlay(
                            RoundedRectangle(cornerRadius: MeeshyRadius.sm)
                                .stroke(theme.inputBorder.opacity(0.3), lineWidth: 1)
                        )
                )
                .padding(.horizontal, MeeshySpacing.xxxl)
                .transition(.opacity.combined(with: .move(edge: .top)))
            }

            Text(String(format: String(localized: "auth.login.server_origin", defaultValue: "Connecté à : %@", bundle: .main), MeeshyConfig.shared.serverOrigin))
                .font(MeeshyFont.relative(MeeshyFont.captionSize, weight: .regular, design: .monospaced))
                .foregroundStyle(theme.textMuted.opacity(0.5))
        }
    }

    /// #21244 — le mot de passe d'un compte part vers le serveur de SON
    /// environnement, et le sélecteur le montre.
    func adoptEnvironment(of account: SavedAccount) {
        MeeshyConfig.shared.applyServerOrigin(account.serverOrigin)
        selectedEnv = MeeshyConfig.shared.selectedEnvironment
        customHost = MeeshyConfig.shared.customHost
        showCustomInput = selectedEnv == .custom
    }

    private func applyCustomHost() {
        let host = customHost.trimmingCharacters(in: .whitespaces)
        guard !host.isEmpty else { return }
        focusedField = nil
        MeeshyConfig.shared.applyEnvironment(.custom, customHost: host)
    }

    // MARK: - Actions

    /// Le premier compte est gardé ; les suivants, selon la case.
    private var keepsNewSession: Bool {
        authManager.offersKeepSignedIn ? keepSignedIn : true
    }

    /// « Me connecter » (#23997) : la porte se lit dans ce qui est saisi
    /// (`LoginDoor`) — mot de passe rempli, la connexion ; vide avec une
    /// adresse, le code et le lien partent ; vide sans adresse, le refus se
    /// dit sous les champs.
    private func attemptContinue() {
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
    private func accessPresentationDismissed() {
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

    private var twoFactorSection: some View {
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
