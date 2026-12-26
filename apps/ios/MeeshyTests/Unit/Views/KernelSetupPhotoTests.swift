import XCTest
import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI
@testable import Meeshy

/// Les photos du parcours de création du Kernel (#26027), sans réseau. Chaque scène se lit à trois battements, en clair et
/// en sombre, puis sur un petit et un grand iPhone, en très grand texte, animations réduites et de droite à gauche.
/// Hors d'une scène SwiftUI, `scenePhase` vaut « arrière-plan » et le voile de protection du Kernel floute la photo : c'est
/// ce qui rendait floues celles de « fichier qui ne s'ouvre pas », pas un défaut de l'écran. D'où `scenePhase` posé ici.
@MainActor
final class KernelSetupPhotoTests: XCTestCase {

    private static let screen = CGSize(width: 402, height: 874)
    private static let small = CGSize(width: 375, height: 667)
    private static let large = CGSize(width: 440, height: 956)
    /// La place que le panneau d'ajout laisse à l'assistant sous sa barre.
    private static let panel = CGSize(width: 402, height: 340)
    /// La grande hauteur, demandée dès l'étape 1 (`KernelSetupView.panelNeed`).
    private static let raisedPanel = CGSize(width: 402, height: 560)

    private func photograph<Content: View>(_ content: Content, named name: String, style: UIUserInterfaceStyle = .light,
                                                size: CGSize = screen) throws {
        guard let scene = UIApplication.shared.connectedScenes.compactMap({ $0 as? UIWindowScene }).first else {
            throw XCTSkip("aucune scène de fenêtre : la photo \(name) ne peut pas être prise")
        }
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = style == .dark ? .dark : .light
        defer { theme.mode = before }
        let window = UIWindow(windowScene: scene)
        // Le simulateur a une encoche. Un panneau n'a rien au-dessus de lui ; un petit iPhone, 20 points de barre d'état.
        let topInset: CGFloat? = size.height < Self.small.height ? MeeshySpacing.sm : (size == Self.small ? 20 : nil)
        window.frame = CGRect(origin: .zero, size: size)
        window.overrideUserInterfaceStyle = style
        let host = UIHostingController(rootView: content
            .padding(.top, topInset ?? 0)
            .background(MeeshyColors.backgroundPrimary(isDark: style == .dark))
            .environment(\.scenePhase, .active))
        if topInset != nil, #available(iOS 16.4, *) { host.safeAreaRegions = [] }
        host.view.frame = window.bounds
        window.rootViewController = host
        window.isHidden = false
        defer { window.isHidden = true }
        host.view.layoutIfNeeded()
        RunLoop.main.run(until: Date().addingTimeInterval(1.2))
        let image = UIGraphicsImageRenderer(bounds: window.bounds).image { _ in
            window.drawHierarchy(in: window.bounds, afterScreenUpdates: true)
        }
        let attachment = XCTAttachment(image: image)
        attachment.name = name
        attachment.lifetime = .keepAlways
        add(attachment)
        XCTAssertGreaterThan(image.size.width * image.size.height, 0)
    }

    /// En très grand texte et dans le panneau, en clair et en sombre. Un écran neuf par photo : son modèle aurait avancé.
    private func photographTightly<Content: View>(_ content: @autoclosure () throws -> Content, named name: String,
                                                  panel: CGSize = raisedPanel) throws {
        for (suffix, style) in [("", UIUserInterfaceStyle.light), ("-sombre", .dark)] {
            try photograph(content().environment(\.dynamicTypeSize, .accessibility3), named: "\(name)-tresGrandTexte\(suffix)", style: style)
            try photograph(content(), named: "\(name)-panneau\(suffix)", style: style, size: panel)
        }
    }

    private func setup(_ advance: (inout KernelSetupFlow) -> Void = { _ in }) throws -> some View {
        let model = KernelVaultModel(service: MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3)), opaque: nil)
        advance(&model.setupFlow)
        return KernelSetupView(model: model, onClose: {})
    }

    private func intro(_ page: KernelIntroPage) throws -> some View {
        try setup { $0.showIntroPage(page) }
    }

    private func beats(of page: KernelIntroPage) -> [Int] {
        let count: Int
        switch page {
        case .purpose: count = KernelPurposeScene.beats
        case .adding: count = KernelAddingScene.beats
        case .privacy: count = KernelPrivacyScene.beats
        case .defense: count = KernelDefenseScene.failures.count
        }
        return [0, count / 2, count - 1]
    }

    // MARK: - La présentation

    func test_photo_intro_threeInstantsOfEachScene() throws {
        for page in KernelIntroPage.allCases {
            for (index, beat) in beats(of: page).enumerated() {
                try photograph(intro(page).environment(\.kernelSceneBeat, beat),
                               named: "presentation-\(page.rawValue + 1)-\(page)-instant\(index + 1)", style: index == 1 ? .dark : .light)
            }
        }
    }

    func test_photo_intro_everyShape() throws {
        for page in KernelIntroPage.allCases {
            let prefix = "presentation-\(page.rawValue + 1)-\(page)"
            try photograph(intro(page).environment(\.meeshyForceReduceMotion, true), named: "\(prefix)-petit", size: Self.small)
            try photograph(intro(page).environment(\.meeshyForceReduceMotion, true), named: "\(prefix)-grand-sombre", style: .dark, size: Self.large)
            try photograph(intro(page).environment(\.meeshyForceReduceMotion, true).environment(\.layoutDirection, .rightToLeft),
                           named: "\(prefix)-droiteAGauche")
            try photographTightly(intro(page).environment(\.meeshyForceReduceMotion, true), named: prefix, panel: Self.panel)
        }
    }

    /// Un serveur qui garde aussi messages, publications et communautés (#26060, #26081).
    func test_photo_intro_withEverythingTheServerKeeps() throws {
        for page in [KernelIntroPage.purpose, .adding] {
            let prefix = "presentation-\(page.rawValue + 1)-\(page)-tout"
            for (index, beat) in beats(of: page).enumerated() {
                try photograph(intro(page).environment(\.kernelSceneBeat, beat).environment(\.kernelHoldsKept, true),
                               named: "\(prefix)-instant\(index + 1)", style: index == 1 ? .dark : .light)
            }
            let still = { try self.intro(page).environment(\.meeshyForceReduceMotion, true).environment(\.kernelHoldsKept, true) }
            try photograph(still(), named: "\(prefix)-petit", size: Self.small)
            try photograph(still().environment(\.layoutDirection, .rightToLeft), named: "\(prefix)-droiteAGauche")
            try photographTightly(still(), named: prefix, panel: Self.panel)
        }
    }

    // MARK: - Quel type de code ?

    func test_photo_codeKind() throws {
        let start: (inout KernelSetupFlow) -> Void = { $0.start() }
        let digits: (inout KernelSetupFlow) -> Void = { $0.start(); $0.chooseKind(.digits) }
        for keys in [2, 6, 8] {
            try photograph(setup(start).environment(\.kernelSceneBeat, keys), named: "type-de-code-\(keys)-touches")
        }
        try photograph(setup(digits).environment(\.kernelSceneBeat, 8), named: "type-de-code-chiffres-sombre", style: .dark)
        try photograph(setup(start).environment(\.kernelSceneBeat, 8), named: "type-de-code-petit", size: Self.small)
        try photograph(setup(start).environment(\.kernelSceneBeat, 8), named: "type-de-code-grand-sombre", style: .dark, size: Self.large)
        try photographTightly(setup(start).environment(\.meeshyForceReduceMotion, true), named: "type-de-code")
        try photograph(setup(start).environment(\.meeshyForceReduceMotion, true).environment(\.layoutDirection, .rightToLeft),
                       named: "type-de-code-droiteAGauche")
    }

    // MARK: - Le reste du parcours

    private static func atCode(_ flow: inout KernelSetupFlow, _ kind: KernelCodeKind = .alphanumeric) {
        flow.start()
        flow.chooseKind(kind)
        flow.continueFromKind()
    }

    private static func atDigitsConfirmation(_ flow: inout KernelSetupFlow) {
        atCode(&flow, .digits)
        flow.draft = "482913"
        _ = flow.submitCode(personalWords: [])
    }

    private static func atConsent(_ flow: inout KernelSetupFlow) {
        atCode(&flow)
        flow.draft = "soleil42mer"
        _ = flow.submitCode(personalWords: [])
        flow.confirm("soleil42mer")
    }

    private static func atCategories(_ flow: inout KernelSetupFlow) {
        atConsent(&flow)
        flow.acceptedNoRecovery = true
        flow.acceptConsent()
    }

    private static func atFolderCode(_ flow: inout KernelSetupFlow) {
        atCategories(&flow)
        flow.toggle(.document)
        flow.finishCategories()
    }

    private static let steps: [(name: String, advance: (inout KernelSetupFlow) -> Void)] = [
        ("etape-2-code-vide", { atCode(&$0) }),
        ("etape-2-code-saisi", { atCode(&$0); $0.draft = "soleil42mer" }),
        ("etape-2-chiffres", { atCode(&$0, .digits) }),
        ("etape-3-confirmation-erreur", { atCode(&$0); $0.draft = "soleil42mer"; _ = $0.submitCode(personalWords: []); $0.confirm("autre") }),
        ("etape-3-confirmation-chiffres", { atDigitsConfirmation(&$0) }),
        ("etape-3-confirmation-chiffres-erreur", { atDigitsConfirmation(&$0); $0.confirm("482914") }),
        ("etape-4-accord", { atConsent(&$0) }),
        ("etape-5-categories", { atCategories(&$0); $0.toggle(.document) }),
        ("etape-5-code-du-dossier", { atFolderCode(&$0) }),
        ("etape-5-confirmation-du-dossier", { atFolderCode(&$0); _ = $0.submitCategoryCode("482913", for: .document) }),
        ("etape-6-creation", { atCategories(&$0); $0.skipCategories() }),
        ("etape-7-pret", { atCategories(&$0); $0.skipCategories(); $0.created() }),
        ("etape-8-interruption", { atCategories(&$0); $0.skipCategories(); $0.creationFailed() }),
        ("etape-9-codes-en-attente", { $0.created(remaining: [.document: "482913"], applied: 0) }),
    ]

    func test_photo_steps_lightAndDark() throws {
        for step in Self.steps {
            try photograph(still(step), named: "\(step.name)-clair")
            try photograph(still(step), named: "\(step.name)-sombre", style: .dark)
        }
    }

    func test_photo_steps_smallAndRightToLeft() throws {
        for step in Self.steps {
            try photograph(still(step), named: "\(step.name)-petit", size: Self.small)
            try photograph(still(step).environment(\.layoutDirection, .rightToLeft), named: "\(step.name)-droiteAGauche")
        }
    }

    func test_photo_steps_largestTextAndPanel() throws {
        for step in Self.steps { try photographTightly(still(step), named: step.name) }
    }

    func test_steps_everyStepAfterTheIntro_hasItsPhoto() {
        var reached = Self.steps.map { step -> KernelSetupFlow.Step in
            var flow = KernelSetupFlow()
            step.advance(&flow)
            return flow.step
        }
        reached.append(.codeKind)
        let expected: [KernelSetupFlow.Step] = [.codeKind, .createCode, .confirmCode, .consent, .categories, .categoryCode(.document),
                                                .categoryConfirm(.document), .creating, .ready, .interrupted, .ownCodesPending]
        for step in expected { XCTAssertTrue(reached.contains(step), "\(step) n'est pas photographiée") }
    }

    /// L'étape sans l'assistant autour : monter `KernelSetupView` sur `.creating` lancerait la création.
    private func still(_ step: (name: String, advance: (inout KernelSetupFlow) -> Void)) throws -> some View {
        try setup(step.advance).environment(\.meeshyForceReduceMotion, true)
    }

    func test_photo_consent_accepted() throws {
        try photograph(KernelSetupConsent(accepted: .constant(true), address: "a•••@exemple.com", onContinue: {}), named: "etape-4-accord-donne-avec-mail")
        try photograph(KernelSetupConsent(accepted: .constant(false), address: "a•••@exemple.com", onContinue: {}), named: "etape-4-accord-avec-mail-sombre", style: .dark)
        try photograph(KernelSetupCreating(), named: "etape-6-creation-seule")
    }

    /// Un champ masqué est vide sur une photo (iOS retire la saisie sécurisée des captures) : révélé, il montre ce que l'app tient.
    func test_photo_typedCode_whenRevealed_isInTheField() throws {
        let screen = RenderedScreen(try setup { Self.atCode(&$0); $0.draft = "soleil42mer" }.environment(\.scenePhase, .active))
        defer { screen.dismount() }
        var reveal = MeeshyPasswordReveal()
        XCTAssertTrue(screen.activate(labeled: reveal.toggleLabel))
        reveal.toggle()
        RunLoop.main.run(until: Date().addingTimeInterval(1))
        let attachment = XCTAttachment(image: try XCTUnwrap(UIImage(data: try XCTUnwrap(screen.snapshotPNG()))))
        attachment.name = "etape-2-code-revele"
        attachment.lifetime = .keepAlways
        add(attachment)
    }

    func test_photo_settingsEntry() throws {
        for style in [UIUserInterfaceStyle.light, .dark] {
            try photograph(VStack { KernelSettingsEntry(); Spacer() }.padding(MeeshySpacing.lg), named: "entree-reglages-\(style == .dark ? "sombre" : "clair")", style: style)
        }
    }
}
