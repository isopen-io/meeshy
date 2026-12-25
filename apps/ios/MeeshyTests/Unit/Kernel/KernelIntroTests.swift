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
        XCTAssertNotEqual(KernelIntroCopy.body(.defense, alertsByMail: true), KernelIntroCopy.body(.defense, alertsByMail: false))
        XCTAssertEqual(KernelIntroCopy.body(.privacy, alertsByMail: true), KernelIntroCopy.body(.privacy, alertsByMail: false))
    }

    func test_adding_namesTheRealGesture() {
        XCTAssertTrue(KernelIntroCopy.body(.adding, alertsByMail: true).contains(MessageActionVerb.keepInKernel.label))
    }

    // MARK: - Tout ce que le Kernel garde (#26060)

    /// Un message, une publication et une communauté ne s'annoncent que si ce serveur sait les garder.
    func test_kinds_followWhatTheServerKeeps() {
        XCTAssertEqual(KernelIntroKind.rows(keepsMessages: false), [KernelIntroKind.folders])
        XCTAssertEqual(KernelIntroKind.rows(keepsMessages: true),
                       [KernelIntroKind.folders, [.message, .publication, .community]])
    }

    /// Chaque puce du Kernel ouvert a sa tuile : la suivante qui s'ajoutera devra se présenter aussi.
    func test_everyFilterOfTheOpenKernel_hasItsTile() {
        for keeps in [false, true] {
            let filters = KernelHomeChip.scrolling(servesMessages: keeps).filter { $0 != .recents }
            XCTAssertEqual(KernelIntroKind.rows(keepsMessages: keeps).joined().count, filters.count, "\(keeps)")
        }
    }

    func test_kinds_eachHasItsOwnNameAndDrawing() {
        let kinds = KernelIntroKind.rows(keepsMessages: true).flatMap { $0 }
        XCTAssertEqual(Set(kinds.map(\.title)).count, kinds.count)
        XCTAssertEqual(Set(kinds.map(\.symbol)).count, kinds.count)
        for kind in kinds { XCTAssertNotNil(UIImage(systemName: kind.symbol), kind.symbol) }
    }

    /// Lu dans chaque langue du catalogue, pas seulement dans celle du simulateur.
    func test_texts_nameTheKeptKinds_inEveryLanguage() throws {
        let words = ["ar": ["رسائل", "منشورات", "مجتمعات"], "de": ["Nachrichten", "Beiträge", "Communities"], "en": ["messages", "posts", "communities"],
                     "es": ["mensajes", "publicaciones", "comunidades"], "fr": ["messages", "publications", "communautés"],
                     "it": ["messaggi", "post", "community"], "pt-BR": ["mensagens", "publicações", "comunidades"]]
        for (language, expected) in words {
            let bundle = try XCTUnwrap(Bundle.main.path(forResource: language, ofType: "lproj").flatMap(Bundle.init(path:)), language)
            let purpose = bundle.localizedString(forKey: "kernel.setup.welcome.body.kept", value: "", table: nil)
            for word in expected { XCTAssertTrue(purpose.contains(word), "\(language) : \(purpose)") }
            let adding = bundle.localizedString(forKey: "kernel.intro.adding.body.messages", value: "", table: nil)
            XCTAssertTrue(adding.contains("…") && adding.contains("%@"), "\(language) : \(adding)")
        }
    }

    func test_anOlderServer_promisesNothingMore() {
        XCTAssertEqual(KernelIntroCopy.body(.purpose, alertsByMail: true, keepsMessages: false), KernelSetupCopy.welcomeBody)
        XCTAssertEqual(KernelIntroCopy.body(.purpose, alertsByMail: true, keepsMessages: true), KernelSetupCopy.welcomeBodyKept)
        XCTAssertEqual(KernelPurposeScene.beats(keepsMessages: false) + 1, KernelPurposeScene.beats(keepsMessages: true))
    }

    /// Les sept tuiles se voient sans faire défiler, petit iPhone compris.
    func test_everyTile_isOnScreen_aboveTheButton() throws {
        for size in [CGSize(width: 402, height: 874), CGSize(width: 375, height: 667)] {
            let screen = RenderedScreen(KernelIntroView(page: .adding, alertsByMail: true, finalLabel: KernelIntroCopy.done,
                                                        onSelect: { _ in }, onContinue: {}, keepsMessages: true)
                .environment(\.meeshyForceReduceMotion, true)
                .padding(.top, 64), size: size, hostSafeArea: size.height > 700)
            defer { screen.dismount() }
            let button = try XCTUnwrap(screen.frame(labeledPrefix: KernelSetupCopy.continueLabel))
            for kind in KernelIntroKind.rows(keepsMessages: true).joined() {
                let tile = try XCTUnwrap(screen.frame(labeledPrefix: kind.title), kind.title)
                XCTAssertLessThanOrEqual(tile.maxY, button.minY - 20, "\(kind.title), \(size)")
            }
        }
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
