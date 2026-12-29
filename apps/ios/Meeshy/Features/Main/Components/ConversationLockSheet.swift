import SwiftUI
import MeeshySDK
import MeeshyUI

struct ConversationLockSheet: View {
    enum Mode {
        case setupMasterPin           // Settings: entrer 6ch → confirmer 6ch → setMasterPin
        case changeMasterPin          // Settings: vérifier 6ch → entrer nouveau 6ch → confirmer
        case removeMasterPin          // Settings: vérifier 6ch → removeMasterPin
        case lockConversation         // Menu: vérifier master 6ch → entrer 4ch → confirmer 4ch
        case unlockConversation       // Menu: entrer 4ch → removeLock
        case openConversation         // Tap: entrer 4ch → onSuccess()
        case unlockAll                // Settings: vérifier master 6ch → removeLocksOutsideKernel
        case enableBiometricUnlock    // Settings: vérifier master 6ch → enableBiometricUnlock
    }

    let mode: Mode
    let conversationId: String?
    let conversationName: String
    let onSuccess: () -> Void

    @Environment(\.dismiss) private var dismiss
    @EnvironmentObject private var theme: ThemeManager

    @State private var pin: String = ""
    @State private var confirmPin: String = ""
    @State private var step: Int = 0
    /// « Trop d'essais » : seul refus qui reste à l'écran, le temps de l'attente qu'il annonce (#26115).
    @State private var waitMessage: String?
    @State private var shakeOffset: CGFloat = 0
    @State private var biometricKind: BiometricKind?

    private let lockManager = ConversationLockManager.shared

    // MARK: - Computed PIN length

    private var pinLength: Int {
        switch mode {
        case .setupMasterPin, .removeMasterPin, .unlockAll, .changeMasterPin, .enableBiometricUnlock:
            return 6
        case .lockConversation:
            return step == 0 ? 6 : 4
        case .unlockConversation, .openConversation:
            return 4
        }
    }

    private var currentPin: String { step == 2 ? confirmPin : pin }

    // MARK: - Body

    var body: some View {
        VStack(spacing: 28) {
            headerSection
            dotsRow
            if let waitMessage {
                Text(waitMessage)
                    .font(.footnote.weight(.semibold))
                    .foregroundStyle(MeeshyColors.error)
                    .meeshyPopTransition(scale: 0.9)
            }
            numpad
            if offersSearchCodeRemoval {
                MeeshyButton(ProtectedChatsCodeCopy.remove, kind: .text, size: .s36, action: removeSearchCode)
                    .accessibilityIdentifier("conversation.protected.code.remove")
            }
            Spacer()
        }
        .overlay(alignment: .topTrailing) {
            MeeshyGlassButton(
                systemImage: "xmark",
                label: String(localized: "common.close", defaultValue: "Fermer", bundle: .main),
                size: .s36,
                tone: .theme
            ) {
                dismiss()
            }
            .padding(MeeshySpacing.lg)
        }
        .presentationDetents([.height(offersSearchCodeRemoval ? 570 : 500)])
        .presentationDragIndicator(.visible)
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: waitMessage)
        .animation(.spring(response: 0.3, dampingFraction: 0.8), value: step)
        .task { await offerBiometricUnlock() }
    }

    // MARK: - Header

    private var headerSection: some View {
        VStack(spacing: MeeshySpacing.sm) {
            Image(systemName: iconName)
                .meeshyScaledFont(44)
                .foregroundStyle(
                    LinearGradient(
                        colors: [MeeshyColors.error, MeeshyColors.indigo600],
                        startPoint: .topLeading,
                        endPoint: .bottomTrailing
                    )
                )
                .padding(.top, MeeshySpacing.xxl)
                .accessibilityHidden(true)

            Text(titleText)
                .font(.headline)
                .foregroundStyle(theme.textPrimary)
                .multilineTextAlignment(.center)

            if let subtitleText {
                Text(subtitleText)
                    .font(.footnote.weight(.medium))
                    .foregroundStyle(theme.textMuted)
                    .multilineTextAlignment(.center)
                    .padding(.horizontal, MeeshySpacing.xxxl)
            }
        }
    }

    // MARK: - Dots

    private var dotsRow: some View {
        HStack(spacing: MeeshySpacing.xl) {
            ForEach(0..<pinLength, id: \.self) { index in
                Circle()
                    .fill(
                        index < currentPin.count
                            ? AnyShapeStyle(LinearGradient(
                                colors: [MeeshyColors.error, MeeshyColors.indigo600],
                                startPoint: .topLeading,
                                endPoint: .bottomTrailing
                            ))
                            : AnyShapeStyle(theme.textMuted.opacity(MeeshyOpacity.medium))
                    )
                    .frame(width: 18, height: 18)
                    .scaleEffect(index < currentPin.count ? 1.15 : 1.0)
                    .animation(.spring(response: 0.2, dampingFraction: 0.6), value: currentPin.count)
            }
        }
        .offset(x: shakeOffset)
        .padding(.vertical, MeeshySpacing.xs)
        // Les points de progression ne sont que visuels : VoiceOver n'a aucun
        // moyen de percevoir combien de chiffres ont été saisis (parité clavier
        // code natif iOS). On regroupe la rangée en un seul élément portant la
        // progression « N sur M ».
        .accessibilityElement(children: .ignore)
        .accessibilityLabel(String(localized: "conversation.lock.a11y.progress", defaultValue: "Chiffres saisis", bundle: .main))
        .accessibilityValue(
            String(
                format: String(localized: "conversation.lock.a11y.progress-value", defaultValue: "%1$d sur %2$d", bundle: .main),
                currentPin.count,
                pinLength
            )
        )
    }

    // MARK: - Numpad

    private var numpad: some View {
        VStack(spacing: MeeshySpacing.mdPlus) {
            ForEach([[1, 2, 3], [4, 5, 6], [7, 8, 9]], id: \.self) { row in
                HStack(spacing: MeeshySpacing.xl) {
                    ForEach(row, id: \.self) { digit in
                        numpadKey(digit: digit)
                    }
                }
            }
            HStack(spacing: MeeshySpacing.xl) {
                biometricKey
                numpadKey(digit: 0)
                Button {
                    deleteLastDigit()
                } label: {
                    Image(systemName: "delete.left.fill")
                        // doctrine 82i — glyphe borné par la touche fixe 76×76 du pavé
                        .font(.system(size: 22, weight: .medium))
                        .foregroundStyle(theme.textPrimary)
                        .frame(width: 76, height: 76)
                }
                .opacity(currentPin.isEmpty ? 0.3 : 1.0)
                .animation(.easeInOut(duration: 0.15), value: currentPin.isEmpty)
                .accessibilityLabel(String(localized: "conversation.lock.a11y.delete", defaultValue: "Supprimer le dernier chiffre", bundle: .main))
                .disabled(currentPin.isEmpty)
            }
        }
    }

    /// La case vide du pavé, ou — à l'ouverture d'une conversation, biométrie
    /// activée — la touche Face ID / Touch ID, comme l'écran de code d'iOS.
    @ViewBuilder
    private var biometricKey: some View {
        if let biometricKind {
            Button {
                Task { await unlockWithBiometrics() }
            } label: {
                Image(systemName: biometricKind.systemImage)
                    .font(.title2.weight(.medium))
                    .foregroundStyle(theme.textPrimary)
                    .frame(width: 76, height: 76)
            }
            .accessibilityLabel(String(localized: "conversation.lock.a11y.biometric", defaultValue: "Déverrouiller avec la biométrie", bundle: .main))
        } else {
            Color.clear.frame(width: 76, height: 76)
        }
    }

    private func numpadKey(digit: Int) -> some View {
        Button {
            appendDigit(digit)
        } label: {
            Text("\(digit)")
                // doctrine 82i — chiffre borné par la touche fixe 76×76 du pavé
                .font(.system(size: 26, weight: .medium, design: .rounded))
                .foregroundStyle(theme.textPrimary)
                .frame(width: 76, height: 76)
                .background(
                    Circle()
                        .fill(theme.mode.isDark
                              ? Color.white.opacity(0.09)
                              : Color.black.opacity(MeeshyOpacity.subtle))
                )
        }
        .disabled(currentPin.count >= pinLength)
    }

    // MARK: - Titles

    private var iconName: String {
        switch mode {
        case .setupMasterPin, .lockConversation:
            return step == 2 ? "lock.shield.fill" : "lock.fill"
        case .changeMasterPin:
            return step == 0 ? "lock.fill" : (step == 2 ? "lock.shield.fill" : "lock.rotation")
        case .removeMasterPin, .unlockConversation, .unlockAll:
            return "lock.open.fill"
        case .openConversation:
            return "lock.fill"
        case .enableBiometricUnlock:
            return lockManager.biometricKind?.systemImage ?? "lock.shield.fill"
        }
    }

    private var titleText: String {
        switch mode {
        case .setupMasterPin:
            return step == 0
                ? String(localized: "conversation.lock.title.createMasterPin", defaultValue: "Créer le code PIN principal", bundle: .main)
                : String(localized: "conversation.lock.title.confirmMasterPin", defaultValue: "Confirmer le code PIN principal", bundle: .main)
        case .changeMasterPin:
            if step == 0 { return String(localized: "conversation.lock.title.verifyMasterPin", defaultValue: "Vérifier le code PIN principal", bundle: .main) }
            if step == 1 { return String(localized: "conversation.lock.title.newMasterPin", defaultValue: "Nouveau code PIN principal", bundle: .main) }
            return String(localized: "conversation.lock.title.confirmNewPin", defaultValue: "Confirmer le nouveau PIN", bundle: .main)
        case .removeMasterPin:
            return String(localized: "conversation.lock.title.removeMasterPin", defaultValue: "Supprimer le code PIN principal", bundle: .main)
        case .lockConversation:
            if step == 0 { return String(localized: "conversation.lock.title.verifyMasterPin", defaultValue: "Vérifier le code PIN principal", bundle: .main) }
            if step == 1 { return String(localized: "conversation.lock.title.conversationCode", defaultValue: "Code de la conversation", bundle: .main) }
            return String(localized: "conversation.lock.title.confirmCode", defaultValue: "Confirmer le code", bundle: .main)
        case .unlockConversation:
            return String(localized: "conversation.lock.title.unlock", defaultValue: "Déverrouiller", bundle: .main)
        case .openConversation:
            return String(localized: "conversation.lock.title.locked", defaultValue: "Conversation verrouillée", bundle: .main)
        case .unlockAll:
            return String(localized: "conversation.lock.title.unlockAll", defaultValue: "Déverrouiller tout", bundle: .main)
        case .enableBiometricUnlock:
            return String(localized: "conversation.lock.title.enableBiometric", defaultValue: "Déverrouillage biométrique", bundle: .main)
        }
    }

    /// Un sous-titre qui répète le titre n'existe pas (épure #18078, règle 2) : « Confirmer le code PIN principal » se suffit.
    private var subtitleText: String? {
        switch mode {
        case .setupMasterPin:
            if step == 0 { return String(localized: "conversation.lock.subtitle.chooseMasterPin", defaultValue: "Choisissez un code PIN principal à 6 chiffres pour sécuriser vos verrous", bundle: .main) }
            return nil
        case .changeMasterPin:
            if step == 0 { return String(localized: "conversation.lock.subtitle.enterCurrentMasterPin", defaultValue: "Saisissez votre code PIN principal actuel", bundle: .main) }
            if step == 1 { return String(localized: "conversation.lock.subtitle.chooseNewMasterPin", defaultValue: "Choisissez un nouveau code PIN principal à 6 chiffres", bundle: .main) }
            return nil
        case .removeMasterPin:
            return String(localized: "conversation.lock.subtitle.confirmRemoval", defaultValue: "Saisissez votre code PIN principal pour confirmer la suppression", bundle: .main)
        case .lockConversation:
            if step == 0 { return String(localized: "conversation.lock.subtitle.authorizeLock", defaultValue: "Saisissez votre code PIN principal pour autoriser le verrouillage", bundle: .main) }
            if step == 1 {
                return String(format: String(localized: "conversation.lock.subtitle.chooseCode", defaultValue: "Choisissez un code à 4 chiffres pour %@", bundle: .main), conversationName)
            }
            return String(format: String(localized: "conversation.lock.subtitle.confirmCodeFor", defaultValue: "Confirmez le code pour %@", bundle: .main), conversationName)
        case .unlockConversation:
            return String(format: String(localized: "conversation.lock.subtitle.enterCodeToUnlock", defaultValue: "Saisissez le code de %@ pour le déverrouiller", bundle: .main), conversationName)
        case .openConversation:
            return String(format: String(localized: "conversation.lock.subtitle.enterCodeToOpen", defaultValue: "Saisissez le code pour accéder à %@", bundle: .main), conversationName)
        case .unlockAll:
            return String(localized: "conversation.lock.subtitle.enterMasterPin", defaultValue: "Saisissez votre code PIN principal", bundle: .main)
        case .enableBiometricUnlock:
            return String(localized: "conversation.lock.subtitle.enterMasterPin", defaultValue: "Saisissez votre code PIN principal", bundle: .main)
        }
    }

    // MARK: - Localized error strings

    private var errPinMismatch: String {
        String(localized: "conversation.lock.error.pinMismatch", defaultValue: "Les PIN ne correspondent pas", bundle: .main)
    }
    private var errMasterPinIncorrect: String {
        String(localized: "conversation.lock.error.masterPinIncorrect", defaultValue: "Code PIN principal incorrect", bundle: .main)
    }
    private var errCodeMismatch: String {
        String(localized: "conversation.lock.error.codeMismatch", defaultValue: "Les codes ne correspondent pas", bundle: .main)
    }
    private var errCodeIncorrect: String {
        String(localized: "conversation.lock.error.codeIncorrect", defaultValue: "Code incorrect", bundle: .main)
    }
    private var errCodeNotSaved: String {
        String(localized: "conversation.lock.error.codeNotSaved", defaultValue: "Le code n'a pas pu être enregistré. Réessayez.", bundle: .main)
    }
    private var errMasterPinStillNeeded: String {
        String(localized: "conversation.lock.error.masterPinStillNeeded", defaultValue: "Des conversations sont encore verrouillées. Déverrouillez-les d'abord.", bundle: .main)
    }

    /// Ce que dit un essai refusé (#11388) : « incorrect », ou, la temporisation
    /// engagée, combien de temps attendre — un refus muet pousserait à
    /// réessayer, et chaque essai rallonge l'attente.
    private func refusal(_ outcome: PinAttemptOutcome, incorrect: String) -> String {
        guard let wait = outcome.retryDelay, wait > 0 else { return incorrect }
        waitMessage = String(
            format: String(localized: "conversation.lock.error.throttled", defaultValue: "Trop d'essais. Réessayez dans %@", bundle: .main),
            MediaFormat.duration(wait, style: .spoken)
        )
        return waitMessage ?? incorrect
    }

    private func masterPinRefusal() -> String? {
        let outcome = lockManager.attemptMasterPin(pin)
        return outcome == .granted ? nil : refusal(outcome, incorrect: errMasterPinIncorrect)
    }

    private func conversationPinRefusal(_ conversationId: String) -> String? {
        let outcome = lockManager.attemptLock(conversationId: conversationId, pin: pin)
        return outcome == .granted ? nil : refusal(outcome, incorrect: errCodeIncorrect)
    }

    // MARK: - Input logic

    private func appendDigit(_ digit: Int) {
        guard currentPin.count < pinLength else { return }
        waitMessage = nil
        if step == 2 {
            confirmPin += "\(digit)"
            if confirmPin.count == pinLength { handleComplete() }
        } else {
            pin += "\(digit)"
            if pin.count == pinLength { handleComplete() }
        }
    }

    private func deleteLastDigit() {
        if step == 2 {
            if !confirmPin.isEmpty { confirmPin.removeLast() }
        } else {
            if !pin.isEmpty { pin.removeLast() }
        }
    }

    private func handleComplete() {
        switch mode {

        case .setupMasterPin:
            if step == 0 {
                withAnimation { step = 2 }
            } else {
                guard pin == confirmPin else { return shakeAndReset(errPinMismatch) }
                guard lockManager.setMasterPin(pin) else { return shakeAndReset(errCodeNotSaved) }
                succeed()
            }

        case .changeMasterPin:
            if step == 0 {
                if let message = masterPinRefusal() { return shakeAndReset(message) }
                withAnimation { step = 1; pin = "" }
            } else if step == 1 {
                withAnimation { step = 2 }
            } else {
                guard pin == confirmPin else { return shakeAndReset(errPinMismatch) }
                guard lockManager.setMasterPin(pin) else { return shakeAndReset(errCodeNotSaved) }
                succeed()
            }

        case .removeMasterPin:
            if let message = masterPinRefusal() { return shakeAndReset(message) }
            guard lockManager.removeMasterPin() else { return shakeAndReset(errMasterPinStillNeeded) }
            succeed()

        case .lockConversation:
            if step == 0 {
                if let message = masterPinRefusal() { return shakeAndReset(message) }
                withAnimation { step = 1; pin = "" }
            } else if step == 1 {
                withAnimation { step = 2 }
            } else {
                guard pin == confirmPin else { return shakeAndReset(errCodeMismatch) }
                guard let id = conversationId else { return }
                guard lockManager.setLock(conversationId: id, pin: pin) else { return shakeAndReset(errCodeNotSaved) }
                succeed()
            }

        case .unlockConversation:
            guard let id = conversationId else { return }
            if let message = conversationPinRefusal(id) { return shakeAndReset(message) }
            lockManager.removeLock(conversationId: id)
            succeed()

        case .openConversation:
            guard let id = conversationId else { return }
            if let message = conversationPinRefusal(id) { return shakeAndReset(message) }
            succeed()

        case .unlockAll:
            if let message = masterPinRefusal() { return shakeAndReset(message) }
            lockManager.removeLocksOutsideKernel()
            succeed()

        case .enableBiometricUnlock:
            let outcome = lockManager.enableBiometricUnlock(authorizedBy: pin)
            guard outcome == .granted else { return shakeAndReset(refusal(outcome, incorrect: errMasterPinIncorrect)) }
            succeed()
        }
    }

    /// Le code de recherche des chats protégés, oublié (#26798). Il se retire dans « Modifier », une fois le code PIN principal
    /// juste saisi : avant, rien dans les Réglages ne dit qu'il existe.
    static func offersSearchCodeRemoval(in mode: Mode, step: Int, asksCode: Bool) -> Bool {
        mode == .changeMasterPin && step == 1 && asksCode
    }

    private var offersSearchCodeRemoval: Bool {
        Self.offersSearchCodeRemoval(in: mode, step: step, asksCode: lockManager.asksProtectedCode)
    }

    private func removeSearchCode() {
        lockManager.removeProtectedCode()
        succeed()
        FeedbackToastManager.shared.showSuccess(ProtectedChatsCodeCopy.removed)
    }

    private func succeed() {
        HapticFeedback.success()
        onSuccess()
        dismiss()
    }

    // MARK: - Biometric unlock (#11388)

    /// À l'ouverture d'une conversation, biométrie activée : la touche apparaît
    /// et le visage est demandé d'emblée — le pavé reste là pour qui préfère
    /// son code, ou pour quand le visage échoue.
    private func offerBiometricUnlock() async {
        guard mode == .openConversation, lockManager.offersBiometricUnlock else { return }
        biometricKind = lockManager.biometricKind
        await unlockWithBiometrics()
    }

    private func unlockWithBiometrics() async {
        guard let id = conversationId else { return }
        let reason = String(
            format: String(localized: "conversation.lock.biometric.reason", defaultValue: "Accéder à %@", bundle: .main),
            conversationName
        )
        guard await lockManager.unlockWithBiometrics(conversationId: id, reason: reason) else { return }
        succeed()
    }

    private func shakeAndReset(_ message: String) {
        if waitMessage == nil { FeedbackToastManager.shared.showNotice(message) } else { FeedbackToastManager.shared.showError(message) }
        withAnimation(.default.repeatCount(4, autoreverses: true).speed(8)) {
            shakeOffset = 8
        }
        Task { @MainActor in
            guard await cancellableSleep(for: .milliseconds(450)) else { return }
            shakeOffset = 0
            pin = ""
            confirmPin = ""
            step = Self.resumedStep(afterRefusalAt: step, in: mode)
        }
    }

    /// Un refus à la confirmation reprend au choix du code : l'étape 1, ou
    /// l'étape 0 pour la création du PIN maître, qui n'en a pas d'autre.
    static func resumedStep(afterRefusalAt step: Int, in mode: Mode) -> Int {
        guard step == 2 else { return step }
        return mode == .setupMasterPin ? 0 : 1
    }
}

// MARK: - La feuille de la porte du routeur (#11386)

/// Présente la feuille du PIN devant l'ouverture que le routeur retient
/// (`Router.pendingLockedOpening`). Montée par les DEUX racines, via
/// `RootIntentRoutingLayer` : quel que soit le chemin qui ouvre une
/// conversation verrouillée, c'est ici que le PIN se demande.
struct ConversationLockGateLayer: ViewModifier {
    @ObservedObject var router: Router

    private var theme: ThemeManager { ThemeManager.shared }

    func body(content: Content) -> some View {
        content.sheet(item: Binding(
            get: { router.pendingLockedOpening },
            set: { opening in if opening == nil { router.abandonLockedOpening() } }
        )) { opening in
            ConversationLockSheet(
                mode: .openConversation,
                conversationId: opening.conversation.id,
                conversationName: opening.conversation.name,
                onSuccess: { router.resumeLockedOpening() }
            )
            .environmentObject(theme)
        }
    }
}

// MARK: - Réglages › Sécurité : la biométrie (#11388)

/// Ouvrir une conversation verrouillée par Face ID / Touch ID. L'activer passe
/// par le master PIN (`.enableBiometricUnlock`) ; le couper, non. Absente sur
/// un appareil sans capteur utilisable ou sans visage / doigt enrôlé.
struct ConversationBiometricUnlockRow: View {
    let color: String

    @ObservedObject private var lockManager: ConversationLockManager
    @State private var showsEnableSheet = false

    init(color: String, lockManager: ConversationLockManager = .shared) {
        self.color = color
        self.lockManager = lockManager
    }

    private var theme: ThemeManager { ThemeManager.shared }

    var body: some View {
        Group {
            if let kind = lockManager.biometricKind {
                Toggle(isOn: Binding(
                    get: { lockManager.biometricUnlockEnabled },
                    set: { enabled in
                        guard enabled else { return lockManager.disableBiometricUnlock() }
                        showsEnableSheet = true
                    }
                )) {
                    HStack(spacing: MeeshySpacing.md) {
                        Image(systemName: kind.systemImage)
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(Color(hex: color))
                            .frame(width: MeeshyControlSize.small, height: MeeshyControlSize.small)
                            .background(
                                RoundedRectangle(cornerRadius: MeeshyRadius.xs)
                                    .fill(Color(hex: color).opacity(MeeshyOpacity.light))
                            )
                            .accessibilityHidden(true)
                        Text(String(localized: "settings.security.biometric_unlock", defaultValue: "Déverrouiller par biométrie", bundle: .main))
                            .font(.subheadline.weight(.medium))
                            .foregroundStyle(theme.textPrimary)
                    }
                }
                .tint(MeeshyColors.indigo500)
                .padding(.horizontal, MeeshySpacing.mdPlus)
                .padding(.bottom, MeeshySpacing.smPlus)
            }
        }
        .sheet(isPresented: $showsEnableSheet) {
            ConversationLockSheet(
                mode: .enableBiometricUnlock,
                conversationId: nil,
                conversationName: String(localized: "settings.security.all_conversations", defaultValue: "toutes les conversations", bundle: .main),
                onSuccess: {}
            )
            .environmentObject(theme)
        }
    }
}
