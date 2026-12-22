import XCTest
import MeeshyUI
@testable import Meeshy

/// Passe d'interface « entrée » (#25800) : les écrans d'entrée (connexion,
/// accueil, lien par e-mail, code, session fermée, validation du compte, entrée
/// invitée, inscription, parcours d'arrivée) bougent par les jetons de K26,
/// posent leurs actions par le kit et ne disent rien deux fois.
@MainActor
final class EntryScreensMotionGuardTests: XCTestCase {

    private func code(_ relativePath: String) throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit(relativePath))
    }

    private static let motionFiles = [
        "Meeshy/Features/Auth/Views/LoginView.swift",
        "Meeshy/Features/Auth/Views/LoginView+AccountPicker.swift",
        "Meeshy/Features/Auth/Views/WelcomeView.swift",
        "Meeshy/Features/Auth/Views/MagicLinkView.swift",
        "Meeshy/Features/Auth/Views/EmailCodeEntry.swift",
        "Meeshy/Features/Auth/Views/EmailVerificationView.swift",
        "Meeshy/Features/Auth/SessionClosedNoticeView.swift",
        "Meeshy/Features/Auth/Arrival/ArrivalCelebrationView.swift",
        "Meeshy/Features/Auth/WorldEntry/WorldGuestEntryView.swift",
        "Meeshy/Features/Auth/Signup/SignupView.swift",
        "Meeshy/Features/Activation/ActivationInviteView.swift",
        "Meeshy/Features/Onboarding/OnboardingOverlay.swift",
        "Meeshy/Features/Onboarding/OnboardingFriendsCard.swift",
    ]

    // MARK: - Mouvement (règle 5)

    func test_entryScreens_whenRead_declareNoLocalCurve() throws {
        for file in Self.motionFiles {
            let source = try code(file)
            XCTAssertFalse(source.contains(".spring("), "\(file) déclare encore un ressort local")
            XCTAssertFalse(source.contains(".easeInOut("), "\(file) déclare encore une courbe locale")
            XCTAssertFalse(source.contains(".easeOut("), "\(file) déclare encore une courbe locale")
            XCTAssertFalse(source.contains("MeeshyAnimation."), "\(file) passe encore par l'ancien ressort")
        }
    }

    func test_onboardingIllustrations_whenRead_keepOnlyTheTimedStoryRing() throws {
        let source = try code("Meeshy/Features/Onboarding/OnboardingIllustrations.swift")
        XCTAssertFalse(source.contains(".spring("), "les illustrations bougent par les jetons de K26")
        XCTAssertEqual(source.components(separatedBy: ".easeInOut(").count - 1, 1,
                       "seul le tracé chronométré de l'anneau de story reste, faute de jeton « tracé »")
    }

    func test_login_whenArriving_cascadesAndLoopsItsHalosThroughTheKit() throws {
        let source = try code("Meeshy/Features/Auth/Views/LoginView.swift")
        XCTAssertTrue(source.contains(".meeshyCascadeFace()"))
        XCTAssertTrue(source.contains(".meeshyCascade(rank: 0)"))
        XCTAssertTrue(source.contains("MeeshyMotion.loopAnimation(.float, isRunning: true, reduce: reduceMotion)"))
        XCTAssertFalse(source.contains("showFields"), "l'apparition est la cascade, pas une opacité à la main")
    }

    func test_welcomeAndSessionClosed_whenArriving_cascade() throws {
        for file in ["Meeshy/Features/Auth/Views/WelcomeView.swift", "Meeshy/Features/Auth/SessionClosedNoticeView.swift"] {
            let source = try code(file)
            XCTAssertTrue(source.contains(".meeshyCascadeFace()"), file)
            XCTAssertTrue(source.contains(".meeshyCascade(rank: 2)"), file)
        }
    }

    // MARK: - Actions du kit (règles 1 et 6)

    func test_primaryActions_whenDrawn_areTheKitButton() throws {
        let expectations: [(String, String)] = [
            ("Meeshy/Features/Auth/Views/LoginView.swift", "isPending: authManager.isLoading || isBusy"),
            ("Meeshy/Features/Auth/Views/MagicLinkView.swift", "isPending: isLoading, action: sendMagicLink"),
            ("Meeshy/Features/Auth/Views/EmailCodeEntry.swift", "isPending: viewModel.isVerifying"),
            ("Meeshy/Features/Auth/Views/EmailVerificationView.swift", "isPending: viewModel.isResending"),
            ("Meeshy/Features/Activation/ActivationInviteView.swift", "isPending: code.isResending"),
        ]
        for (file, pending) in expectations {
            let source = try code(file)
            XCTAssertTrue(source.contains("MeeshyButton("), "\(file) dessine encore son bouton")
            XCTAssertTrue(source.contains(pending), "\(file) : l'attente se dit SUR le bouton du kit")
            XCTAssertFalse(source.contains("ProgressView()"), "\(file) : plus de roue seule à la place du titre")
        }
    }

    func test_welcome_whenDrawn_hasTwoKitButtonsInOneColumn() throws {
        let source = try code("Meeshy/Features/Auth/Views/WelcomeView.swift")
        XCTAssertTrue(source.contains("kind: .primary, size: .s50, width: .fill"))
        XCTAssertTrue(source.contains("kind: .outline, size: .s50, width: .fill"))
        XCTAssertTrue(source.contains("\"welcome.createAccount\""))
        XCTAssertTrue(source.contains("\"welcome.signIn\""))
    }

    func test_backButtons_whenDrawn_areOneGlassDiscAtTheLeadingCorner() throws {
        let login = try code("Meeshy/Features/Auth/Views/LoginView.swift")
        XCTAssertTrue(login.contains("MeeshyGlassButton(systemImage: \"chevron.backward\", label: label, size: .s36"))
        let picker = try code("Meeshy/Features/Auth/Views/LoginView+AccountPicker.swift")
        XCTAssertTrue(picker.contains("loginBackButton(label: String(localized: \"a11y.back\""))
        XCTAssertFalse(picker.contains("Image(systemName: \"chevron.backward\")"), "un seul retour, celui du kit")
        let world = try code("Meeshy/Features/Auth/WorldEntry/WorldGuestEntryView.swift")
        XCTAssertTrue(world.contains("MeeshyGlassButton(systemImage: \"chevron.backward\""))
        XCTAssertTrue(world.contains("Color.clear.frame(width: Self.backDiameter, height: Self.backDiameter)"),
                      "l'équilibre suit le disque, pas sa cible")
    }

    func test_accessDoors_whenClosing_useTheSemanticCancelCross() throws {
        for file in ["Meeshy/Features/Auth/Views/MagicLinkView.swift", "Meeshy/Features/Auth/Views/EmailVerificationView.swift"] {
            let source = try code(file)
            XCTAssertTrue(source.contains("ToolbarItem(placement: .cancellationAction)"), file)
            XCTAssertTrue(source.contains("Image(systemName: \"xmark\")"), "\(file) ferme par un ✕")
        }
    }

    func test_environmentChip_whenDrawn_isTheKitBadge() throws {
        let source = try code("Meeshy/Features/Auth/Views/AccountSwitcherSheet.swift")
        XCTAssertTrue(source.contains("MeeshyBadge(.label(label), kind: .warn)"))
        XCTAssertTrue(source.contains("\"accounts.row.environment\""))
    }

    // MARK: - Ni bouton ni information en double (règle 3)

    func test_codeEntry_whenProvenElsewhere_saysTheCheckOnce_andLeavesTheColumnToItsHost() throws {
        let source = try code("Meeshy/Features/Auth/Views/EmailCodeEntry.swift")
        XCTAssertFalse(source.contains("checkmark.seal.fill"), "la coche est déjà dans « Adresse confirmée ✓ »")
        XCTAssertFalse(source.contains(".padding(.horizontal, MeeshySpacing.xxxl)"), "l'hôte fixe la colonne")
        XCTAssertTrue(source.contains(".meeshyMotion(.rise, value: viewModel.addressProvenElsewhere)"))
    }

    func test_worldEntry_whenUnavailable_offersOneClose_andRowsSayTheLanguageOnce() throws {
        let source = try code("Meeshy/Features/Auth/WorldEntry/WorldGuestEntryView.swift")
        XCTAssertFalse(source.contains("Button(WorldGuestEntryCopy.close)"), "le disque du haut ferme déjà")
        XCTAssertFalse(source.contains("language.code.uppercased()"), "l'endonyme suffit")
        XCTAssertEqual(source.components(separatedBy: ".padding(.horizontal, Self.columnMargin)").count - 1, 2,
                       "les deux étapes partagent une colonne")
    }

    func test_signupClaim_whenRead_isSpokenOnce() throws {
        let source = try code("Meeshy/Features/Auth/Signup/SignupView+Card.swift")
        XCTAssertFalse(source.contains(".accessibilityHint(Self.claimNote)"), "la note est déjà écrite dessous")
        XCTAssertTrue(source.contains("\"auth.signup.email.notMe\""))
    }

    func test_activationGate_whenItsTitleSaysIt_theStepKeepsItsLabelSilent() throws {
        let gate = try code("Meeshy/Features/Activation/EmailVerificationGateScreen.swift")
        XCTAssertTrue(gate.contains("showsLabel: false"))
        let invite = try code("Meeshy/Features/Activation/ActivationInviteView.swift")
        XCTAssertFalse(invite.contains("\"activation.email.done\""), "une seule clé iOS pour « Adresse confirmée ✓ »")
        XCTAssertTrue(invite.contains("\"emailVerification.success\""))
    }

    // MARK: - L'envol des points, dérivé du jeton

    func test_rewardFlight_fullMotion_settlesWhenTheTravelArrives() {
        let timing = OnboardingRewardFlightTiming(reduce: false)
        let travel = MeeshyMotionRecipe.resolve(token: .travel).durationMilliseconds
        XCTAssertEqual(timing.motionMilliseconds, travel)
        XCTAssertEqual(timing.settleMilliseconds, timing.startDelayMilliseconds + travel)
        XCTAssertLessThanOrEqual(timing.startDelayMilliseconds, MeeshyMotionRecipe.nonLoopCeilingMilliseconds)
    }

    func test_rewardFlight_reducedMotion_keepsThePointsReadableBeforeTheShortFade() {
        let timing = OnboardingRewardFlightTiming(reduce: true)
        XCTAssertEqual(timing.motionMilliseconds, MeeshyMotionRecipe.reducedFadeMilliseconds)
        XCTAssertGreaterThanOrEqual(timing.startDelayMilliseconds, 1_500, "le « +N » se lit avant de s'effacer")
        XCTAssertEqual(timing.settleMilliseconds, timing.startDelayMilliseconds + MeeshyMotionRecipe.reducedFadeMilliseconds)
    }
}
