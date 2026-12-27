import XCTest
import SwiftUI
import UIKit
@testable import Meeshy
import MeeshySDK
import MeeshyUI

/// #26027 — la présentation animée avant la création, et « Quel type de code ? » : l'ordre des pages, passer,
/// revenir, revoir ; ce qui se dit se calcule ou se lit dans la loi, jamais dans un texte recopié.
@MainActor
final class KernelIntroTests: XCTestCase {

    // MARK: - Les pages

    func test_pages_goFromTheUseToTheDefense() {
        XCTAssertEqual(KernelIntroPage.allCases, [.purpose, .adding, .privacy, .defense])
        XCTAssertEqual(KernelSetupFlow().introPage, .purpose)
    }

    func test_continueIntro_turnsThePages_andTheLastOneStartsTheCreation() {
        var flow = KernelSetupFlow()
        var seen = [flow.introPage]
        while flow.step == .welcome, seen.count < 10 {
            flow.continueIntro()
            if flow.step == .welcome { seen.append(flow.introPage) }
        }
        XCTAssertEqual(seen, KernelIntroPage.allCases)
        XCTAssertEqual(flow.step, .codeKind)
    }

    func test_skipping_isOneGesture_fromAnyPage() {
        for page in KernelIntroPage.allCases {
            var flow = KernelSetupFlow()
            flow.showIntroPage(page)
            flow.start()
            XCTAssertEqual(flow.step, .codeKind)
        }
    }

    func test_backFromTheCodeKind_returnsToThePageThatWasLeft() {
        var flow = KernelSetupFlow()
        flow.showIntroPage(.privacy)
        flow.start()

        flow.back()

        XCTAssertEqual(flow.step, .welcome)
        XCTAssertEqual(flow.introPage, .privacy)
    }

    func test_aPageCannotTurn_onceTheCreationHasBegun() {
        var flow = KernelSetupFlow()
        flow.start()
        flow.showIntroPage(.defense)
        XCTAssertEqual(flow.introPage, .purpose)
        flow.continueIntro()
        XCTAssertEqual(flow.step, .codeKind)
    }

    func test_leavingThePage_startsThePresentationOver() {
        var flow = KernelSetupFlow()
        flow.showIntroPage(.defense)
        flow.pageLeft()
        XCTAssertEqual(flow, KernelSetupFlow())
    }

    func test_replaying_neverTouchesTheCreation() {
        let replay = KernelIntroReplay.nextPage(after: .purpose)
        XCTAssertEqual(replay, .adding)
        XCTAssertNil(KernelIntroReplay.nextPage(after: .defense), "la dernière page se ferme, elle ne crée rien")
    }

    // MARK: - L'échelle, lue dans la loi

    func test_ladder_isReadFromTheAttemptPolicy() {
        let hour: TimeInterval = 3_600
        XCTAssertEqual(KernelAttemptLadder.rungs.map(\.first), [3, 5, 7, 10])
        XCTAssertEqual(KernelAttemptLadder.rungs.map(\.last), [3, 5, 9, 10])
        XCTAssertEqual(KernelAttemptLadder.rungs.map(\.lockFor), [1 * hour, 12 * hour, 48 * hour, 0])
        XCTAssertEqual(KernelAttemptLadder.rungs.map(\.destroys), [false, false, false, true])
        XCTAssertEqual(KernelAttemptLadder.rungs.last?.first, KernelAttemptPolicy.destroyAt)
    }

    func test_ladder_everyFailureUpToTheEnd_findsItsRung() {
        XCTAssertNil(KernelAttemptLadder.reached(after: 2))
        XCTAssertEqual(KernelAttemptLadder.reached(after: 4)?.first, 3)
        XCTAssertEqual(KernelAttemptLadder.reached(after: 9)?.first, 7)
        XCTAssertEqual(KernelAttemptLadder.reached(after: 10)?.destroys, true)
    }

    func test_theMailIsPromised_onlyToSomeoneWhoHasAnAddress() {
        let said: (KernelIntroPage, Bool) -> String = { KernelIntroCopy.body($0, alertsByMail: $1, keepsMessages: true) }
        XCTAssertNotEqual(said(.defense, true), said(.defense, false))
        XCTAssertEqual(said(.privacy, true), said(.privacy, false))
    }

    func test_adding_namesTheRealGesture() {
        for keeps in [false, true] {
            XCTAssertTrue(KernelIntroCopy.body(.adding, alertsByMail: true, keepsMessages: keeps).contains(MessageActionVerb.keepInKernel.label))
        }
    }

    // MARK: - Messages, publications et communautés (#26060, #26081)

    /// La même question au serveur décide de tout : la première phrase ne nomme que ce qu'il sait garder.
    func test_presentation_ofTheKernel_namesOnlyWhatTheServerKeeps() async throws {
        let sentence = { KernelIntroCopy.body(.purpose, alertsByMail: false, keepsMessages: $0) }
        XCTAssertNotEqual(sentence(true), sentence(false))
        for keeps in [false, true] {
            let model = try await modelWithoutKernel(keeps: keeps)
            let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}))
            defer { screen.dismount() }
            for _ in 0..<100 where !screen.says(sentence(keeps)) { try await Task.sleep(for: .milliseconds(50)) }

            XCTAssertTrue(screen.says(sentence(keeps)), "\(keeps)")
            XCTAssertFalse(screen.says(sentence(!keeps)), "\(keeps)")
        }
    }

    private func modelWithoutKernel(keeps: Bool = false) async throws -> KernelVaultModel {
        let model = KernelVaultModel(service: MockKernelService(status: try KernelKeptVaultTests.bareStatus("NONE", keeps: keeps)), opaque: MockKernelOpaque(),
                                     backgroundTasks: RecordingBackgroundTasks(), keptAvailability: KernelKeptVaultTests.availability())
        await model.refresh()
        return model
    }

    // MARK: - Une seule sortie (#22844)

    /// Dans les Réglages, la barre porte l'unique « Fermer », au-dessus du titre de l'assistant.
    func test_theAssistant_openedFromTheSettings_hasOneClose() async throws {
        let model = try await modelWithoutKernel()
        let screen = RenderedScreen(KernelSettingsSheet(model: model))
        defer { screen.dismount() }
        // La barre se pose après le contenu : la compter trop tôt laisserait passer une croix en trop.
        let isSettled = { () -> Bool in
            guard let title = self.assistantTitle(on: screen) else { return false }
            return self.closes(on: screen).contains { $0.midY < title.minY }
        }
        for _ in 0..<100 where !isSettled() { try await Task.sleep(for: .milliseconds(50)) }

        XCTAssertTrue(isSettled(), "la barre et l'assistant sont à l'écran : \(screen.labels)")
        XCTAssertEqual(closes(on: screen).count, 1, "\(closes(on: screen))")
    }

    /// Dans le panneau d'ajout, personne d'autre ne ferme : l'assistant montre sa croix.
    func test_theAssistant_openedFromThePanel_showsItsOwnClose() async throws {
        let model = try await modelWithoutKernel()
        let screen = RenderedScreen(KernelRootView(model: model, onLeave: {}))
        defer { screen.dismount() }
        for _ in 0..<100 where assistantTitle(on: screen) == nil { try await Task.sleep(for: .milliseconds(50)) }

        XCTAssertEqual(closes(on: screen).count, 1, "\(screen.labels)")
    }

    private func assistantTitle(on screen: RenderedScreen) -> CGRect? {
        screen.frame(labeled: String(localized: "kernel.title", defaultValue: "Kernel"))
    }

    /// Le cadre de chaque bouton « Fermer ». Un bouton et le mot qu'il contient se disent tous deux : ils n'en font qu'un.
    private func closes(on screen: RenderedScreen) -> [CGRect] {
        let words = [String(localized: "kernel.close", defaultValue: "Fermer"), KernelSetupCopy.close]
        let frames = screen.nodes.filter { words.contains($0.label ?? "") && !$0.frame.isEmpty }.map(\.frame)
        return frames.reduce(into: [CGRect]()) { places, frame in
            let isKnown = places.contains { place in
                place.contains(CGPoint(x: frame.midX, y: frame.midY)) || frame.contains(CGPoint(x: place.midX, y: place.midY))
            }
            if !isKnown { places.append(frame) }
        }
    }

    // MARK: - Ce que la page « Ajouter » montre

    /// Une conversation entière ne se garde pas encore : la page dit « Messages ». Chaque sorte tient à l'écran.
    func test_adding_showsMessagesPublicationsAndCommunities_onlyWhenKept() throws {
        let size = CGSize(width: 402, height: 650)
        let kept = [KernelIntroCopy.kept(.conversations), KernelBookmarkCopy.folder, KernelBookmarkCopy.communities]
        for keeps in [false, true] {
            let screen = RenderedScreen(KernelIntroPageView(page: .adding, isCurrent: true, alertsByMail: false)
                .environment(\.kernelHoldsKept, keeps).environment(\.meeshyForceReduceMotion, true), size: size, hostSafeArea: false)
            defer { screen.dismount() }

            XCTAssertNotNil(screen.frame(labeled: KernelCategoryLabel.title(.document)))
            for title in kept {
                let frame = screen.frame(labeled: title)
                XCTAssertEqual(frame != nil, keeps, title)
                XCTAssertTrue(frame.map { CGRect(origin: .zero, size: size).contains($0) } ?? true, title)
            }
            XCTAssertNil(screen.frame(labeled: KernelKeptCopy.folder))
        }
    }

    func test_sceneHeight_theSecondRowOfKinds_shrinksTheScene_neverTheText() {
        let height = { KernelIntroLayout.sceneHeight(in: $0, isAccessibilitySize: false, kindsRows: $1) }
        XCTAssertEqual(height(650, 1) - height(650, 2), KernelIntroLayout.kindsRowHeight, accuracy: 0.01)
        XCTAssertEqual(height(400, 1), height(400, 2), "trop bas, la page ne montre aucune rangée")
        XCTAssertEqual(height(480, 2), 135.2, accuracy: 0.01)
    }

    // MARK: - Les scènes

    func test_aScene_playsOnlyWhenSeen_andNeverWithReducedMotion() {
        XCTAssertTrue(KernelSceneClock.plays(isCurrent: true, isActive: true, reduceMotion: false))
        XCTAssertFalse(KernelSceneClock.plays(isCurrent: false, isActive: true, reduceMotion: false))
        XCTAssertFalse(KernelSceneClock.plays(isCurrent: true, isActive: false, reduceMotion: false))
        XCTAssertFalse(KernelSceneClock.plays(isCurrent: true, isActive: true, reduceMotion: true))
    }

    func test_aScene_restsOnItsLastBeat_whichTellsTheWholeStory() {
        XCTAssertEqual(KernelSceneClock.firstBeat(of: 6, reduceMotion: true), 5)
        XCTAssertEqual(KernelSceneClock.firstBeat(of: 6, reduceMotion: false), 0)
        XCTAssertEqual(KernelSceneClock.next(after: 5, of: 6), 0)
        XCTAssertGreaterThan(KernelSceneClock.hold(on: 5, of: 6), KernelSceneClock.hold(on: 1, of: 6))
    }

    func test_theDefenseScene_endsWithTheDestruction() {
        XCTAssertEqual(KernelDefenseScene.failures.last, KernelAttemptPolicy.destroyAt)
        XCTAssertEqual(KernelDefenseScene.failures, KernelDefenseScene.failures.sorted())
        for rung in KernelAttemptLadder.rungs { XCTAssertTrue(KernelDefenseScene.failures.contains(rung.first)) }
    }

    // MARK: - Le type de code

    /// On dit lequel est le plus difficile à trouver, sans aligner de grands nombres (demande du porteur).
    func test_codeKinds_saySimplyWhichIsHarderToFind() {
        let strong = KernelSetupCopy.kindSpoken(.alphanumeric)
        XCTAssertTrue(strong.contains(KernelSetupCopy.alphanumericDetail))
        XCTAssertTrue(strong.contains(KernelSetupCopy.ruleLength), "la longueur minimale reste dite")
        XCTAssertTrue(KernelSetupCopy.kindSpoken(.digits).contains(KernelSetupCopy.digitsDetail))
        XCTAssertGreaterThan(KernelCodeKind.alphanumeric.sampleStrength, KernelCodeKind.digits.sampleStrength)
        for kind in [KernelCodeKind.alphanumeric, .digits] {
            XCTAssertFalse(KernelSetupCopy.kindSpoken(kind).contains(".."), "une phrase finie ne prend pas un second point")
        }
    }

    /// Les deux choix se voient d'un coup d'œil, petit iPhone compris.
    func test_bothCodeKinds_fitAboveTheButton() throws {
        for size in [CGSize(width: 402, height: 874), CGSize(width: 375, height: 667)] {
            let screen = RenderedScreen(KernelSetupKindChoice(kind: .alphanumeric, choose: { _ in }, onContinue: {})
                .environment(\.kernelSceneBeat, KernelCodeKind.alphanumeric.minimumLength)
                .padding(.top, 96), size: size, hostSafeArea: size.height > 700)
            defer { screen.dismount() }
            let digits = try XCTUnwrap(screen.frame(labeledPrefix: KernelSetupCopy.kindName(.digits)))
            let button = try XCTUnwrap(screen.frame(labeledPrefix: KernelSetupCopy.continueLabel))
            XCTAssertLessThanOrEqual(digits.maxY, button.minY, "\(size)")
        }
    }

    func test_theSampleCodes_obeyTheRulesTheyIllustrate() {
        for kind in [KernelCodeKind.alphanumeric, .digits] {
            let checklist = KernelCodeChecklist.evaluate(kind.sample, kind: kind, personalWords: [])
            XCTAssertTrue(checklist.passes, kind.sample)
            XCTAssertEqual(kind.sample.count, kind.minimumLength)
        }
        XCTAssertGreaterThan(KernelCodeKind.alphanumeric.sampleStrength, KernelCodeKind.digits.sampleStrength)
    }

    // MARK: - Lisible en clair

    /// Les rangées du kit s'écrivent en blanc par défaut (un ton fait pour un média) : sur la page claire, on ne les lisait pas.
    func test_categoryNames_areDarkInk_onTheLightPage() throws {
        let theme = ThemeManager.shared
        let before = theme.mode
        theme.mode = .light
        defer { theme.mode = before }
        let screen = RenderedScreen(KernelSetupCategories(ownCode: [], toggle: { _ in }, onCreate: {}, onSkip: {})
            .background(Color.white).environment(\.colorScheme, .light))
        defer { screen.dismount() }
        let row = try XCTUnwrap(screen.frame(labeledPrefix: KernelCategoryLabel.title(.document)))
        let image = try XCTUnwrap(UIImage(data: try XCTUnwrap(screen.snapshotPNG()))?.cgImage)
        let scale = CGFloat(image.width) / 402
        // Entre le médaillon et l'interrupteur : les mots, et rien d'autre.
        let words = CGRect(x: row.minX + 72, y: row.minY, width: 110, height: row.height)
            .applying(CGAffineTransform(scaleX: scale, y: scale))
        XCTAssertGreaterThan(Self.darkPixels(of: try XCTUnwrap(image.cropping(to: words))), 100)
    }

    // MARK: - L'accord ferme la porte

    /// Sans la case, « Continuer » ne répond pas, et l'écran dit pourquoi.
    func test_consent_continueAnswers_onlyOnceTheBoxIsChecked() throws {
        var bottoms: [Bool: CGFloat] = [:]
        for accepted in [false, true] {
            var continued = 0
            let screen = RenderedScreen(KernelSetupConsent(accepted: .constant(accepted), address: nil, onContinue: { continued += 1 }))
            _ = screen.activate(labeled: KernelSetupCopy.continueLabel, borne: 1)
            XCTAssertEqual(continued, accepted ? 1 : 0)
            bottoms[accepted] = try XCTUnwrap(screen.frame(labeledPrefix: KernelSetupCopy.continueLabel)).maxY
            screen.dismount()
        }
        XCTAssertLessThan(try XCTUnwrap(bottoms[false]), try XCTUnwrap(bottoms[true]), "le motif s'écrit sous le bouton")
    }

    private static func darkPixels(of image: CGImage) -> Int {
        var bytes = [UInt8](repeating: 255, count: image.width * image.height)
        bytes.withUnsafeMutableBytes { buffer in
            CGContext(data: buffer.baseAddress, width: image.width, height: image.height, bitsPerComponent: 8, bytesPerRow: image.width,
                      space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue)?
                .draw(image, in: CGRect(x: 0, y: 0, width: image.width, height: image.height))
        }
        return bytes.count { $0 < 90 }
    }
}
