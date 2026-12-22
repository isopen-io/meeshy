import XCTest
import Combine
import SwiftUI
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les constats d'audit des Réglages (#18315) soldés avec les deux strates
/// (#18589) : un bouton qui a un effet visible, un envoi qui ne part qu'une
/// fois, une apparition qui se fond. Les gardes de source portent sur ce qui ne
/// laisse aucune trace hors du rendu (une transition, un `.disabled`) ; le
/// reste se prouve par le comportement.
@MainActor
final class SettingsAuditFixesTests: XCTestCase {

    private final class FailingCircleNotifyService: CircleNotifyServiceProviding, @unchecked Sendable {
        private struct Unreachable: Error {}
        func load() async throws -> CircleNotifyPreferences { throw Unreachable() }
        func update(_ key: CircleNotifyKey, to choice: RelationAudienceChoice) async throws -> RelationAudienceChoice { choice }
    }

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    // MARK: - « Noter l'app » a toujours un effet

    func test_reviewLink_opensTheWriteReviewPageOfMeeshy() {
        let link = SupportReviewLink.url.absoluteString
        XCTAssertTrue(link.contains("apps.apple.com/app/id6760208591"), link)
        XCTAssertTrue(link.hasSuffix("action=write-review"), link)
    }

    func test_supportView_rateButton_noLongerDependsOnTheReviewQuota() throws {
        let support = try code("Meeshy/Features/Settings/Views/SupportView.swift")
        XCTAssertFalse(support.contains("requestReview()"), "iOS ne présente pas toujours l'invite : le bouton restait inerte")
        XCTAssertTrue(support.contains("openURL(SupportReviewLink.url)"))
    }

    // MARK: - « Réessayer » se voit

    func test_load_retryAfterAFailure_passesThroughLoading() async {
        let defaults = UserDefaults(suiteName: "SettingsAuditFixesTests.\(UUID().uuidString)") ?? .standard
        let sut = CircleNotifySettingsViewModel(service: FailingCircleNotifyService(), networkMonitor: FakeNetworkMonitor(isOnline: true),
                                                defaults: defaults, accountId: nil, onRefusal: { _ in })
        var states: [CircleNotifySettingsViewModel.LoadState] = []
        let recording = sut.$loadState.sink { states.append($0) }
        await sut.load()
        await sut.load()
        recording.cancel()
        XCTAssertEqual(states, [.loading, .unavailable, .loading, .unavailable])
    }

    // MARK: - Un envoi de code part une fois

    func test_emailVerify_isGuardedAgainstASecondTap() throws {
        let email = try code("Meeshy/Features/Settings/Views/SecurityEmailSection.swift")
        XCTAssertTrue(email.contains("guard !emailLoading else { return }"))
        XCTAssertTrue(email.contains(".disabled(emailLoading)"))
        XCTAssertTrue(email.contains("SecurityVerifyGlyph(isSending: emailLoading)"), "l'envoi en cours se voit")
    }

    func test_phoneVerify_isGuardedAgainstASecondTap() throws {
        let phone = try code("Meeshy/Features/Settings/Views/SecurityPhoneSection.swift")
        XCTAssertTrue(phone.contains(".disabled(phoneFlow.isSending)"))
        XCTAssertTrue(phone.contains("SecurityVerifyGlyph(isSending: phoneFlow.isSending)"))
        let flow = try code("Meeshy/Features/Settings/ViewModels/PhoneChangeFlowModel.swift")
        XCTAssertTrue(flow.contains("guard !isSending else { return }"))
    }

    // MARK: - Le profil vocal créé se voit au retour

    func test_voiceManage_reloadsTheProfileWhenTheWizardCloses() throws {
        let manage = try code("Meeshy/Features/Settings/Views/VoiceProfileManageView.swift")
        XCTAssertTrue(manage.contains(".sheet(isPresented: $showWizard, onDismiss: { Task { await viewModel.loadProfile() } })"))
    }

    // MARK: - Ce qui apparaît se fond

    func test_settings_logoutVeil_fadeIsCarriedByItsContainer() throws {
        let buttons = try code("Meeshy/Features/Settings/Views/SettingsSessionButtons.swift")
        XCTAssertTrue(buttons.contains("value: isVisible)"), "le fondu observe la valeur, hors de la vue insérée")
        let settings = try code("Meeshy/Features/Settings/Views/SettingsView.swift")
        XCTAssertTrue(settings.contains("SettingsLogoutVeil(isVisible: isLoggingOut)"))
        XCTAssertFalse(settings.contains("withAnimation("), "chaque animation des Réglages lit « réduire les animations »")
    }

    /// Un `withAnimation` nu ignore la préférence « Réduire les animations »
    /// de l'app : chaque changement d'état animé passe par l'aide qui la lit.
    func test_securityAndTwoFactor_everyAnimatedChange_readsReduceMotion() throws {
        for path in ["Meeshy/Features/Settings/Views/TwoFactorSetupView.swift",
                     "Meeshy/Features/Settings/Views/SecurityEmailSection.swift"] {
            let source = try code(path)
            XCTAssertNil(source.range(of: "(?<![A-Za-z])withAnimation", options: .regularExpression), "\(path) anime sans lire la réduction")
            XCTAssertTrue(source.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"), path)
        }
    }

    func test_focusHighlight_readsBothHalvesOfReduceMotion() throws {
        let focus = try code("Meeshy/Features/Settings/Views/SettingsFocus.swift")
        XCTAssertTrue(focus.contains("@Environment(\\.meeshyForceReduceMotion)"), "la préférence de l'app éteint aussi la pulsation")
        XCTAssertNil(focus.range(of: "(?<![A-Za-z])withAnimation", options: .regularExpression))
    }

    func test_settings_riviereRow_fadesWhenReadingModesToggle() throws {
        let settings = try code("Meeshy/Features/Settings/Views/SettingsView.swift")
        XCTAssertTrue(settings.contains("value: readingModesEnabled)"))
        XCTAssertTrue(settings.contains(".contentTransition(.opacity)"))
    }

    func test_voiceWizard_stepsFadeIntoEachOther() throws {
        let wizard = try code("Meeshy/Features/Settings/Views/VoiceProfileWizardView.swift")
        XCTAssertTrue(wizard.contains("value: viewModel.currentStep)"))
        XCTAssertTrue(wizard.contains(".transition(.opacity)"))
    }

    func test_activeSessions_revokedRowFadesOut() throws {
        let sessions = try code("Meeshy/Features/Settings/Views/ActiveSessionsView.swift")
        XCTAssertTrue(sessions.contains("value: viewModel.otherSessions.map(\\.id))"))
    }

    func test_encryptedDevice_codeFadesInPlaceOfTheButton() throws {
        let sheet = try code("Meeshy/Features/Settings/Views/EncryptedDevices/EncryptedDeviceSheet.swift")
        XCTAssertTrue(sheet.contains("value: shown != nil)"))
    }

    // MARK: - Recette du 2026-11-15 et contre-audit (#18589)

    func test_rowTitles_onTwoLines_alignLeading_neverCentered() throws {
        XCTAssertTrue(try code("Meeshy/Features/Settings/Views/SettingsSectionCard.swift").contains(".multilineTextAlignment(.leading)"),
                      "« Utilisateurs bloqués », « Exporter mes données » se centraient en grand texte")
        let fold = try code("Meeshy/Features/Settings/Views/SettingsAnnexFold.swift")
        XCTAssertTrue(fold.contains(".multilineTextAlignment(.leading)"), "le résumé du pli se centrait")
        XCTAssertTrue(fold.contains(".frame(maxWidth: .infinity, alignment: .leading)"))
    }

    func test_interfaceLanguageMenu_label_reachesTheTapTarget() throws {
        XCTAssertTrue(try code("Meeshy/Features/Settings/Views/SettingsInterfaceLanguageMenu.swift").contains(".meeshyTapTarget()"),
                      "le libellé du menu ne faisait que 20 pt de haut")
    }

    func test_settingsSheet_declaresItselfToTheSurfaceRegistry() throws {
        XCTAssertTrue(try code("Meeshy/Features/Settings/Views/SettingsSheetContent.swift").contains("content.closesForConversationOpening(.sheet)"))
    }

    func test_phoneFlow_underReducedMotion_stillWalksEveryStep() {
        let flow = PhoneChangeFlowModel()
        flow.reducesMotion = true

        flow.beginEditing()
        XCTAssertEqual(flow.step, .editing)
        flow.cancel()
        XCTAssertEqual(flow.step, .idle)
    }

    func test_phoneFlow_animatesThroughTheMotionHelper_neverARawSpring() throws {
        let model = try code("Meeshy/Features/Settings/ViewModels/PhoneChangeFlowModel.swift")
        XCTAssertFalse(model.contains("withAnimation"), "les étapes jouaient en plein sous « Réduire les animations »")
        XCTAssertTrue(model.contains("reduceMotion: reducesMotion"))
        XCTAssertTrue(try code("Meeshy/Features/Settings/Views/SecurityPhoneSection.swift").contains("phoneFlow.reducesMotion = reduceMotion"))
    }

    func test_securityErrors_fadeIn_insteadOfJumping() throws {
        let phone = try code("Meeshy/Features/Settings/Views/SecurityPhoneSection.swift")
        XCTAssertTrue(phone.contains(".meeshyMotion(.rise, value: phoneFlow.error)"))
        let email = try code("Meeshy/Features/Settings/Views/SecurityEmailSection.swift")
        XCTAssertTrue(email.contains(".meeshyMotion(.rise, value: emailError)"))
        for source in [phone, email] {
            XCTAssertTrue(source.contains(".transition(.opacity)"))
        }
    }
}

/// La passe d'interface des Réglages (#25634, règles de #21517) : le kit
/// remplace ce qui était dessiné à la main, chaque mouvement passe par un jeton
/// de K26, et rien n'est écrit deux fois sur un même écran.
@MainActor
final class SettingsKitPassTests: XCTestCase {

    private func code(_ path: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(path))
    }

    private static let views = "Meeshy/Features/Settings/Views/"

    // MARK: - Thème

    func test_themeTile_isFixed_andNeverOneOfThePickerGlyphs() {
        XCTAssertFalse(ThemePreference.allCases.map(\.icon).contains(SettingsView.themeTileIcon),
                       "la tuile redisait le segment choisi juste dessous")
    }

    func test_themePicker_offersTheThreePreferences_inOrder_withTheirGlyphs() {
        let options = SettingsThemePicker.options
        XCTAssertEqual(options.map(\.id), ThemePreference.allCases)
        XCTAssertEqual(options.map(\.systemImage), ThemePreference.allCases.map(\.icon))
    }

    func test_themePicker_isTheKitSegmented_neverHandDrawnSegments() throws {
        let picker = try code(Self.views + "SettingsThemePicker.swift")
        XCTAssertTrue(picker.contains("MeeshySegmented("))
        XCTAssertFalse(picker.contains("RoundedRectangle("))
    }

    // MARK: - Mouvement

    func test_settingsScreen_movesOnlyThroughK26Tokens() throws {
        let settings = try code(Self.views + "SettingsView.swift")
        XCTAssertTrue(settings.contains("meeshyWithMotion(.morph, reduceMotion: reduceMotion)"), "le thème")
        XCTAssertTrue(settings.contains("meeshyWithMotion(.travel, reduceMotion: reduce)"), "le défilement vers un réglage désigné")
        XCTAssertTrue(settings.contains(".meeshyMotion(.rise, value: readingModesEnabled)"), "la Rivière")
        XCTAssertFalse(settings.contains("MeeshyAnimation."))
        XCTAssertFalse(settings.contains(".easeInOut"))
    }

    func test_folds_shareOneToggle_whoseChevronTurnsUnderTheRiseToken() throws {
        let fold = try code(Self.views + "SettingsAnnexFold.swift")
        XCTAssertTrue(fold.contains("meeshyWithMotion(.rise, reduceMotion: reduceMotion)"))
        XCTAssertTrue(fold.contains(".rotationEffect(.degrees(isUnfolded ? 180 : 0))"))
        XCTAssertFalse(fold.contains("MeeshyAnimation."))
        let about = try code(Self.views + "AboutView.swift")
        XCTAssertTrue(about.contains("SettingsFoldToggle("))
        XCTAssertFalse(about.contains("chevron.up"), "deux plis, deux gestes : le chevron d'À propos s'échangeait")
        XCTAssertFalse(about.contains(".isSelected"), "un pli s'annonce Déplié/Replié, pas sélectionné")
    }

    func test_securityErrorsAndSteps_moveUnderTheRiseToken() throws {
        let email = try code(Self.views + "SecurityEmailSection.swift")
        XCTAssertTrue(email.contains("meeshyWithMotion(.rise, reduceMotion: reduceMotion, change)"))
        let flow = try code("Meeshy/Features/Settings/ViewModels/PhoneChangeFlowModel.swift")
        XCTAssertTrue(flow.contains("meeshyWithMotion(.rise, reduceMotion: reducesMotion, change)"))
        for source in [email, flow] { XCTAssertFalse(source.contains("MeeshyAnimation.")) }
    }

    // MARK: - Pied de session

    func test_sessionButtons_areKitButtons_andTheVeilIsKitGlass() throws {
        let buttons = try code(Self.views + "SettingsSessionButtons.swift")
        XCTAssertEqual(buttons.components(separatedBy: "MeeshyButton(").count - 1, 3)
        XCTAssertTrue(buttons.contains("kind: .outline, width: .fill, tint: theme.textPrimary"), "changer de compte garde l'habit neutre (#8286)")
        XCTAssertTrue(buttons.contains("kind: .danger, width: .fill"))
        XCTAssertTrue(buttons.contains("kind: .outline, width: .fill, tint: MeeshyColors.error"))
        XCTAssertEqual(buttons.components(separatedBy: "HapticFeedback.heavy()").count - 1, 2)
        XCTAssertTrue(buttons.contains(".meeshyMotion(.rise, value: isVisible)"))
        XCTAssertTrue(buttons.contains(".meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.lg)"))
        XCTAssertFalse(buttons.contains(".ultraThinMaterial"))
        XCTAssertFalse(buttons.contains(".easeInOut"))
    }

    func test_focusHighlight_lightsInMorph_andFadesInRise() throws {
        let focus = try code(Self.views + "SettingsFocus.swift")
        XCTAssertTrue(focus.contains("meeshyWithMotion(.morph, reduceMotion: reduce) { lit = true }"))
        XCTAssertTrue(focus.contains("meeshyWithMotion(.rise, reduceMotion: reduce) { lit = false }"))
        XCTAssertFalse(focus.contains("repeatCount"))
        XCTAssertFalse(focus.contains(".easeInOut"))
    }

    // MARK: - En-têtes de section : un site, le SDK

    /// Treize copies locales de l'en-tête (glyphe + capitales suivies) aux
    /// métriques divergentes : il n'en reste qu'une, `SettingsSectionHeader`.
    func test_settingsSectionHeaders_areNeverRedrawnInTheApp() throws {
        let root = AppSourceGuard.appRoot.appendingPathComponent("Meeshy/Features/Settings")
        let files = try XCTUnwrap(FileManager.default.enumerator(at: root, includingPropertiesForKeys: nil))
            .compactMap { $0 as? URL }
            .filter { $0.pathExtension == "swift" }
        XCTAssertGreaterThan(files.count, 40, "le balayage voit les Réglages")
        let copies = try files.filter { url in
            let source = AppSourceGuard.stripComments(try String(contentsOf: url, encoding: .utf8))
            return source.contains(".uppercased()") && source.contains(".tracking(")
        }.map(\.lastPathComponent)
        XCTAssertEqual(copies, [], "l'en-tête de section est SettingsSectionHeader (MeeshyUI/Settings)")
    }

    // MARK: - Sécurité

    func test_twoFactor_statusRow_saysOnlyTheState_andItsButtonsAreKit() throws {
        let section = try code(Self.views + "SecurityTwoFactorSection.swift")
        XCTAssertFalse(section.contains("2fa_status_label"), "« Statut 2FA » redisait l'en-tête")
        XCTAssertFalse(section.contains("SecurityFieldIcon(\"shield.lefthalf.filled\""), "le bouclier de l'en-tête n'est pas redit")
        XCTAssertTrue(section.contains(".accessibilityLabel(title)"))
        XCTAssertEqual(section.components(separatedBy: "size: .s36").count - 1, 3)
        XCTAssertFalse(section.contains("Capsule()"))
    }

    func test_conversationLock_moreMenu_existsOnlyWithSomethingToOffer() {
        XCTAssertFalse(SecurityConversationLockSection.offersMore(lockedCount: 0, offersRemoval: false))
        XCTAssertTrue(SecurityConversationLockSection.offersMore(lockedCount: 2, offersRemoval: false))
        XCTAssertTrue(SecurityConversationLockSection.offersMore(lockedCount: 0, offersRemoval: true))
    }

    func test_conversationLock_countIsAPluralOfTheCatalog_writtenOnce() throws {
        XCTAssertTrue(SecurityLockWords.locksText(count: 3).contains("3"))
        XCTAssertFalse(SecurityLockWords.locksText(count: 3).contains("(s)"))
        let section = try code(Self.views + "SecurityConversationLockSection.swift")
        XCTAssertFalse(section.contains("verrou(s)"))
        XCTAssertFalse(section.contains("checkmark.shield.fill"), "« Configuré » se dit sans bouclier qui le redouble")
        XCTAssertFalse(section.contains("(\\(lockedCount))"), "le compte n'est plus redit sur le bouton")
        XCTAssertEqual(section.components(separatedBy: "SecurityLockWords.locksText(count: lockedCount)").count - 1, 1)
    }

    func test_conversationLock_rareActionsLiveBehindTheMore_andInVoiceOverActions() throws {
        let section = try code(Self.views + "SecurityConversationLockSection.swift")
        XCTAssertTrue(section.contains("SettingsMoreMenu("))
        XCTAssertTrue(section.contains(".accessibilityActions {"))
        XCTAssertTrue(section.contains("if lockManager.offersMasterPinRemoval {"), "offersMasterPinRemoval gouverne toujours Supprimer")
        XCTAssertFalse(section.contains("adaptiveGlassProminent"))
        XCTAssertFalse(section.contains("Capsule().fill(MeeshyColors.warning)"))
        XCTAssertTrue(section.contains("kind: .accent, size: .s36, tint: MeeshyColors.error"))
    }

    func test_securityScreen_rowsAreNavigationRows_whoseTilesDoNotRepeatTheirHeaders() throws {
        let view = try code(Self.views + "SecurityView.swift")
        XCTAssertEqual(view.components(separatedBy: "SettingsNavigationRow(").count - 1, 2)
        XCTAssertTrue(view.contains("\"settings.security.change_password.a11y\", defaultValue: \"Changer le mot de passe\""))
        XCTAssertEqual(view.components(separatedBy: "\"laptopcomputer.and.iphone\"").count - 1, 1, "le glyphe des sessions n'est plus redit")
        XCTAssertTrue(view.contains("meeshyWithMotion(.travel, reduceMotion: reduce)"))
        XCTAssertFalse(view.contains("MeeshyAnimation."))
    }

    func test_verticalTouchSlack_reaches44pt_withoutWidening() {
        let path = SettingsVerticalSlackShape.compactText
            .path(in: CGRect(x: 0, y: 0, width: 80, height: 32))
        XCTAssertEqual(path.boundingRect.height, 44, accuracy: 0.001)
        XCTAssertEqual(path.boundingRect.width, 80, accuracy: 0.001, "deux voisins d'une même ligne ne se chevauchent pas")
    }

    func test_emailAndPhone_rowsShowTheValue_andTheirButtonsAreKitOrSlackened() throws {
        for (name, slackened) in [("SecurityEmailSection.swift", 3), ("SecurityPhoneSection.swift", 2)] {
            let section = try code(Self.views + name)
            XCTAssertFalse(section.contains("Capsule()"), name)
            XCTAssertFalse(section.contains("ProgressView().scaleEffect"), "\(name) : l'attente se lit sur le bouton du kit")
            XCTAssertTrue(section.contains("MeeshyButtonPair {"), name)
            XCTAssertEqual(section.components(separatedBy: ".contentShape(SettingsVerticalSlackShape.compactText)").count - 1, slackened, name)
            XCTAssertFalse(section.contains("SecurityFieldIcon(\"envelope.fill\"") || section.contains("SecurityFieldIcon(\"phone.fill\""), name)
        }
        let email = try code(Self.views + "SecurityEmailSection.swift")
        XCTAssertTrue(email.contains("isPending: confirmation.isConfirming"))
        XCTAssertTrue(email.contains(".accessibilityIdentifier(\"settings.security.email.confirmLink\")"))
    }

    // MARK: - 2FA, mot de passe, suppression

    func test_twoFactorSetup_buttonsAreKit_noDecorativeQR_andTheSuccessCelebrates() throws {
        let view = try code(Self.views + "TwoFactorSetupView.swift")
        XCTAssertFalse(view.contains("Image(systemName: \"qrcode\")"), "un symbole de QR au-dessus du vrai QR")
        XCTAssertTrue(view.contains("Image(systemName: \"exclamationmark.triangle\")"), "le repli quand le QR ne se décode pas reste")
        XCTAssertFalse(view.contains("Capsule()"))
        XCTAssertFalse(view.contains("ProgressView().scaleEffect"))
        XCTAssertTrue(view.contains("isPending: verifying"))
        XCTAssertTrue(view.contains("kind: .danger, width: .fill, isPending: disabling"))
        XCTAssertEqual(view.components(separatedBy: "MeeshyStateBlock(kind: .error").count - 1, 2, "Réessayer est le bloc d'état du kit")
        XCTAssertTrue(view.contains("meeshyWithMotion(.travel, reduceMotion: reduceMotion, change)"))
        XCTAssertTrue(view.contains("MeeshyMotion.animation(named: .celebrate, reduce: false)"))
        XCTAssertTrue(view.contains("celebrate { step = .showBackupCodes(viewModel.recoveryCodes) }"))
        XCTAssertFalse(view.contains("MeeshyAnimation."))
        for identifier in ["twoFactor.setup.next", "twoFactor.disable.submit", "twoFactor.backupCodes.submit"] {
            XCTAssertTrue(view.contains("\"\(identifier)\""), identifier)
        }
    }

    func test_twoFactorDisable_bodyDoesNotRepeatTheBarTitle() throws {
        let view = try code(Self.views + "TwoFactorSetupView.swift")
        XCTAssertFalse(view.contains("2fa_disable_title"))
        XCTAssertTrue(view.contains("2fa_disable_nav_title"))
        XCTAssertTrue(view.contains("2fa_disable_warning"))
    }

    func test_copyKey_hasAnExtendedTouch_andTheCheckStaysOnTheButton() throws {
        let view = try code(Self.views + "TwoFactorSetupView.swift")
        XCTAssertTrue(view.contains(".contentShape(Rectangle().inset(by: -MeeshyTapTarget.inset(forVisualSide: MeeshyControlSize.compact)))"))
        XCTAssertTrue(view.contains("copiedKey ? \"checkmark\" : \"doc.on.doc\""))
    }

    func test_changePassword_kitButton_kitGlass_tokenMotion() throws {
        let view = try code(Self.views + "ChangePasswordView.swift")
        XCTAssertTrue(view.contains("kind: .primary, width: .fill, isPending: isSaving"))
        XCTAssertTrue(view.contains(".accessibilityIdentifier(\"auth.password.change.submit\")"))
        XCTAssertTrue(view.contains(".meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl)"))
        XCTAssertTrue(view.contains(".accessibilityElement(children: .combine)"))
        XCTAssertTrue(view.contains("MeeshyMotion.animation(named: .celebrate, reduce: false)"))
        XCTAssertTrue(view.contains("meeshyWithMotion(.rise, reduceMotion: reduceMotion)"))
        for gone in [".ultraThinMaterial", ".easeInOut", "MeeshyAnimation."] { XCTAssertFalse(view.contains(gone), gone) }
    }

    func test_deleteAccount_kitButtons_kitGlass_tokenMotion() throws {
        let view = try code(Self.views + "DeleteAccountView.swift")
        XCTAssertTrue(view.contains("kind: .danger, width: .fill, isPending: isDeleting"))
        XCTAssertTrue(view.contains("HapticFeedback.heavy()"))
        XCTAssertTrue(view.contains("EmailSpamFolderHint()"))
        XCTAssertTrue(view.contains("account.delete.button.hint.ready"))
        XCTAssertTrue(view.contains(".meeshyGlass(in: RoundedRectangle(cornerRadius: MeeshyRadius.xl)"))
        for gone in [".ultraThinMaterial", "MeeshyAnimation.", ".fill(MeeshyColors.brandGradient)"] { XCTAssertFalse(view.contains(gone), gone) }
    }

    // MARK: - Notifications, téléchargement auto, partage de lieu

    func test_orderedDays_anyTapOrder_isStoredInTheOrderOfTheWeek() {
        XCTAssertEqual(NotificationSettingsView.orderedDays([.sun, .mon, .wed]), [.mon, .wed, .sun])
        XCTAssertEqual(NotificationSettingsView.orderedDays([]), [])
        XCTAssertEqual(NotificationSettingsView.orderedDays(Set(DndDay.allCases)), DndDay.allCases)
    }

    func test_dnd_windowRowsExistOnlyWhenDndIsOn_andTheDaysAreKitChips() throws {
        let view = try code(Self.views + "NotificationSettingsView.swift")
        XCTAssertTrue(view.contains("if prefs.notification.dndEnabled {"))
        XCTAssertTrue(view.contains(".meeshyMotion(.rise, value: prefs.notification.dndEnabled)"))
        XCTAssertTrue(view.contains("MeeshyChipRow("))
        XCTAssertTrue(view.contains("mode: .multiple"))
        XCTAssertTrue(view.contains("accessibilityLabel: dayAccessibilityLabel($0)"))
        XCTAssertFalse(view.contains("Capsule()"))
        XCTAssertTrue(view.contains("MeeshyInfoNoted(note: SettingsInfoNotes.bringOff"), "la note (i) du Bring reste")
    }

    func test_notifications_sectionsAndRowsAreTheSDKs() throws {
        let view = try code(Self.views + "NotificationSettingsView.swift")
        XCTAssertTrue(view.contains("SettingsCard(tint: color, content: content)"))
        XCTAssertTrue(view.contains("SettingsRow(icon: icon, title: title, color: color, trailing: trailing)"))
        XCTAssertFalse(view.contains(".frame(width: 28, height: 28)"))
    }

    func test_mediaDownload_oneRowPerType_whoseMenuCarriesThePolicies() throws {
        let view = try code(Self.views + "MediaDownloadSettingsView.swift")
        XCTAssertEqual(view.components(separatedBy: "policyRow(title: String(localized:").count - 1, 4, "quatre rangées appelées, la déclaration n'est pas comptée")
        XCTAssertTrue(view.contains("Picker(title, selection: binding)"))
        XCTAssertTrue(view.contains(".accessibilityValue(binding.wrappedValue.shortLabel)"))
        XCTAssertFalse(view.contains("policyPicker("))
        for store in ["$store.preferences.image", "$store.preferences.audio", "$store.preferences.audioTranslation", "$store.preferences.video"] {
            XCTAssertTrue(view.contains(store), store)
        }
    }

    func test_mediaDownload_togglesAreTheSDKRow_withTheirNotes() throws {
        let view = try code(Self.views + "MediaDownloadSettingsView.swift")
        XCTAssertTrue(view.contains("SettingsRow(icon: icon, title: title, subtitle: subtitle, color: iconColor,"))
        XCTAssertFalse(view.contains("fieldIcon("))
        XCTAssertFalse(view.contains("Divider()"))
    }

    func test_locationSharing_checkExistsOnlyOnTheChosenRow_andMovesInMorph() throws {
        let view = try code("Meeshy/Features/Settings/Components/LocationSharingSettingsSection.swift")
        XCTAssertFalse(view.contains(".opacity(isSelected ? 1 : 0)"))
        XCTAssertTrue(view.contains(".meeshyMotion(.morph, value: isSelected)"))
    }

    func test_dataExport_formatIsKitTiles_buttonCarriesWaitAndResult_rowsAreTheSDKs() throws {
        let view = try code(Self.views + "DataExportView.swift")
        XCTAssertTrue(view.contains("MeeshyChoiceTiles("))
        XCTAssertTrue(view.contains("selection: .single(selectedFormat.rawValue)"))
        XCTAssertTrue(view.contains("isPending: isExporting, action: performExport"))
        XCTAssertTrue(view.contains("settings.data.export.button.done"), "le résultat reste sur le bouton")
        XCTAssertTrue(view.contains("MeeshyMotion.animation(named: .celebrate, reduce: false)"))
        XCTAssertTrue(view.contains("SettingsRow(icon: icon, title: title, color: color)"))
        for gone in ["ProgressView()", ".frame(width: 28, height: 28)", "ForEach(ExportFormat.allCases)"] {
            XCTAssertFalse(view.contains(gone), gone)
        }
    }

    // MARK: - Bloqués et sessions

    func test_unblockLabel_namesThePerson_throughTheCatalogFormat() {
        let label = BlockedUsersView.unblockLabel(for: "Ana Zed")
        XCTAssertTrue(label.contains("Ana Zed"))
        XCTAssertFalse(label.contains("%@"))
    }

    func test_blockedUsers_unblockIsASmallKitButton() throws {
        let view = try code(Self.views + "BlockedUsersView.swift")
        XCTAssertTrue(view.contains("kind: .tinted, size: .s36"))
        XCTAssertTrue(view.contains(".accessibilityLabel(Self.unblockLabel(for: user.name))"))
        XCTAssertFalse(view.contains("defaultValue: \"Débloquer \\(user.name)\""), "plus de valeur interpolée sous une clé explicite")
        XCTAssertTrue(view.contains(".swipeActions(edge: .trailing"), "le balayage reste")
    }

    func test_activeSessions_buttonsAreKit_andTheListMovesInRise() throws {
        let view = try code(Self.views + "ActiveSessionsView.swift")
        XCTAssertTrue(view.contains("kind: .danger, width: .fill, isPending: viewModel.isRevoking"))
        XCTAssertTrue(view.contains("kind: .text, size: .s36, tint: MeeshyColors.error"))
        XCTAssertTrue(view.contains("sessions.revoke.a11y"))
        XCTAssertTrue(view.contains(".meeshyMotion(.rise, value: viewModel.otherSessions.map(\\.id))"))
        XCTAssertFalse(view.contains("MeeshyAnimation."))
    }

    // MARK: - Profil vocal

    func test_voiceDuration_isSaidByTheSystem_withTheNumber_neverAnInterpolatedDefault() {
        let text = VoiceProfileManageView.durationText(seconds: 65, locale: Locale(identifier: "en_US"))
        XCTAssertTrue(text.contains("1"), text)
        XCTAssertTrue(text.contains("5"), text)
        XCTAssertFalse(VoiceProfileManageView.durationText(seconds: 0, locale: Locale(identifier: "fr_FR")).isEmpty)
    }

    func test_voiceManage_deleteLivesBehindTheMore_onlyWithAProfile() throws {
        let view = try code(Self.views + "VoiceProfileManageView.swift")
        XCTAssertTrue(view.contains("trailing: { moreMenu }"))
        XCTAssertTrue(view.contains("if viewModel.profile != nil {"))
        XCTAssertTrue(view.contains("SettingsMoreMenu("))
        XCTAssertTrue(view.contains("showDeleteConfirmation = true"))
        XCTAssertTrue(view.contains("voice.profile.deleteAlert.message"), "l'alerte de confirmation reste")
        XCTAssertFalse(view.contains("actionsSection"))
    }

    func test_voiceManage_cardsAreTheSettingsCards_andAddIsASmallKitButtonOfItsRow() throws {
        let view = try code(Self.views + "VoiceProfileManageView.swift")
        XCTAssertTrue(view.contains("systemImage: \"plus\", kind: .tinted, size: .s36, tint: accent"))
        XCTAssertFalse(view.contains(".adaptiveGlass(in: Capsule()"))
        XCTAssertEqual(view.components(separatedBy: "SettingsCard(tint: accentColor)").count - 1, 2)
        XCTAssertFalse(view.contains("voice.profile.totalDuration.value"))
        XCTAssertTrue(view.contains("if profile.isReady {"), "le partage public n'existe qu'avec un profil prêt")
    }

    func test_voiceWizard_stepsTravel_andItsButtonsAreKitInTheHostAccent() throws {
        let view = try code(Self.views + "VoiceProfileWizardView.swift")
        XCTAssertTrue(view.contains(".meeshyMotion(.travel, value: viewModel.currentStep)"))
        XCTAssertEqual(view.components(separatedBy: "kind: .accent, width: .fill, tint: accent").count - 1, 3)
        XCTAssertTrue(view.contains(".disabled(viewModel.isLoading || !viewModel.hasChosenBirthDate)"))
        XCTAssertFalse(view.contains(".easeInOut"))
        XCTAssertFalse(view.contains(".opacity(viewModel.hasChosenBirthDate ? 1 : 0.5)"))
    }

    // MARK: - Boutique

    func test_packsPage_segment_neverRepeatsTheScreenTitle() {
        let shop = String(localized: "settings.packs.shop", defaultValue: "Boutique", bundle: .main)
        let options = PacksSettingsView.pageOptions
        XCTAssertEqual(options.map(\.id), [.shop, .mine])
        XCTAssertFalse(options.map(\.title).contains(shop), "« Boutique » est le titre de l'écran, pas un segment")
    }

    func test_packsPage_isTheKitSegmentedAndChipRow_neverAHandDrawnGradientChip() throws {
        let view = try code(Self.views + "PacksSettingsView.swift")
        XCTAssertTrue(view.contains("role: .tabs, tone: .theme"))
        XCTAssertTrue(view.contains(".accessibilityIdentifier(\"settings.packs.page\")"))
        XCTAssertTrue(view.contains("MeeshyChipRow("))
        XCTAssertFalse(view.contains(".pickerStyle(.segmented)"))
        XCTAssertFalse(view.contains("Capsule().fill(MeeshyColors.brandGradient)"))
    }

    // MARK: - Appareils chiffrés

    func test_encryptedDevices_buttonsAreKit_andTheCodeMorphsInPlaceOfTheButton() throws {
        let sheet = try code(Self.views + "EncryptedDevices/EncryptedDeviceSheet.swift")
        XCTAssertTrue(sheet.contains(".meeshyMotion(.morph, value: shown != nil)"))
        XCTAssertTrue(sheet.contains("kind: prominent ? .primary : .tinted, width: .fill"))
        XCTAssertFalse(sheet.contains(".easeInOut"))
        let list = try code(Self.views + "EncryptedDevices/EncryptedDevicesView.swift")
        XCTAssertTrue(list.contains("systemImage: \"qrcode.viewfinder\", kind: .primary, width: .fill"))
        XCTAssertTrue(list.contains(".disabled(model.loadState == .offline)"))
        XCTAssertTrue(list.contains("e2ee.devices.scan.hint"))
    }

    // MARK: - Support et stockage : les rangées du SDK

    func test_supportOpensHint_carriesTheTitle_neverAPlaceholder() {
        let hint = SupportView.opensHint("FAQ")
        XCTAssertTrue(hint.contains("FAQ"), hint)
        XCTAssertFalse(hint.contains("%"), hint)
    }

    func test_supportAndStorage_useTheSDKRows_neverALocalCopy() throws {
        for file in ["SupportView.swift", "DataStorageView.swift"] {
            let view = try code(Self.views + file)
            XCTAssertTrue(view.contains("SettingsCard(tint:"), file)
            XCTAssertTrue(view.contains("SettingsRow(icon:"), file)
            XCTAssertFalse(view.contains("func fieldIcon("), file)
            XCTAssertFalse(view.contains("SettingsSectionBackground("), file)
        }
        XCTAssertFalse(try code(Self.views + "SupportView.swift").contains("defaultValue: \"Ouvre \\("))
    }

    // MARK: - Relecture : ce que la passe avait déplacé

    /// L'en-tête des Licences vit dans des piles CENTRÉES : sa copie locale se
    /// calait à gauche par son propre cadre, celui du SDK n'en porte pas.
    func test_licensesHeaders_stayLeadingAligned_inTheirCenteredStacks() throws {
        for file in ["LicensesAGPLSection.swift", "LicensesLibsignalSection.swift", "LicensesView.swift"] {
            let view = try code(Self.views + file)
            XCTAssertEqual(Self.modifierAfterCall("SettingsSectionHeader(", in: view),
                           ".frame(maxWidth: .infinity, alignment: .leading)", file)
        }
    }

    /// Le bouton d'export prend la teinte de l'écran puis le vert du succès :
    /// `.primary` peint la marque et ignore la teinte.
    func test_exportButton_paintsItsTint_andReadsTheForcedReduceMotion() throws {
        let view = try code(Self.views + "DataExportView.swift")
        XCTAssertTrue(view.contains("kind: .accent, width: .fill,"))
        XCTAssertFalse(view.contains("kind: .primary"))
        XCTAssertTrue(view.contains("tint: exportComplete ? MeeshyColors.success : Color(hex: accentColor)"))
        XCTAssertTrue(view.contains("MeeshyMotion.shouldReduce(system: systemReduceMotion, userForced: forcedReduceMotion)"))
    }

    /// La cible compile sous l'isolation MainActor par défaut : une `Shape`
    /// neuve est `nonisolated`, comme toutes les formes de l'app.
    func test_verticalSlackShape_isNonisolated() throws {
        let chrome = try code(Self.views + "SecuritySectionChrome.swift")
        XCTAssertTrue(chrome.contains("nonisolated struct SettingsVerticalSlackShape: Shape"))
    }

    /// Le premier modificateur posé après l'appel `call` (parenthèses appariées).
    private static func modifierAfterCall(_ call: String, in source: String) -> String? {
        guard let start = source.range(of: call) else { return nil }
        var depth = 1
        var index = start.upperBound
        while index < source.endIndex, depth > 0 {
            if source[index] == "(" { depth += 1 }
            if source[index] == ")" { depth -= 1 }
            index = source.index(after: index)
        }
        let rest = source[index...].drop(while: { $0.isWhitespace })
        guard let end = rest.firstIndex(of: "\n") else { return String(rest) }
        return String(rest[..<end]).trimmingCharacters(in: .whitespaces)
    }
}
