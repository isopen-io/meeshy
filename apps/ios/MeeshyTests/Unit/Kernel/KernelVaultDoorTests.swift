import Combine
import CryptoKit
import MeeshySDK
import MeeshyUI
import SwiftUI
import UIKit
import XCTest
@testable import Meeshy

/// #26080 — la porte du coffre suit le vrai travail de `unlock` : fermée tant que le serveur n'a pas accepté le code,
/// entrouverte ensuite, puis ouverte au rythme des dossiers lus.
@MainActor
final class KernelVaultDoorTests: XCTestCase {
    private static let code = "code-du-kernel-1"

    // MARK: - Les étapes, dites par le modèle

    func test_unlock_whileTheServerHasNotAnswered_theDoorStaysClosed() async throws {
        let (model, service) = try locked()
        await service.holdUnlockFinish()

        let unlocking = Task { await model.unlock(code: Self.code, warmsRecents: true) }
        await service.untilUnlockFinishWaits()

        XCTAssertEqual(model.door, .checking)
        XCTAssertEqual(model.door.openness, 0)
        await service.releaseUnlockFinish()
        _ = await unlocking.value
    }

    func test_unlock_accepted_theDoorIsAjar_untilAFolderIsRead() async throws {
        let (model, service) = try locked()
        await service.hold(.items)

        let unlocking = Task { await model.unlock(code: Self.code, warmsRecents: true) }
        await service.untilWaiting(at: .items)

        XCTAssertEqual(model.door, .ajar)
        await service.release(.items)
        _ = await unlocking.value
        XCTAssertEqual(model.door, .opening(1))
    }

    func test_unlock_theDoorOpensOneFolderAtATime_andNeverGoesBack() async throws {
        let (model, _) = try locked()
        var seen: [KernelVaultDoor] = []
        let watching = model.$door.sink { seen.append($0) }
        defer { watching.cancel() }

        let outcome = await model.unlock(code: Self.code, warmsRecents: true)

        XCTAssertEqual(outcome, .opened)
        XCTAssertEqual(seen.map(\.openness), seen.map(\.openness).sorted())
        let folders = KernelCategory.allCases.count
        let read = (1...folders).map { KernelVaultDoor.reading($0, of: folders) }
        XCTAssertEqual(seen.filter { if case .opening = $0 { true } else { false } }.prefix(folders).map { $0 }, read)
    }

    func test_unlock_wrongCode_theDoorNeverMoves() async throws {
        let (model, service) = try locked()
        await service.rejectNextUnlock(with: try Self.failure())
        var seen: [KernelVaultDoor] = []
        let watching = model.$door.sink { seen.append($0) }
        defer { watching.cancel() }

        _ = await model.unlock(code: "mauvais-code", warmsRecents: true)

        XCTAssertTrue(seen.allSatisfy { $0.openness == 0 })
        XCTAssertEqual(model.door, .closed)
    }

    func test_unlock_leftWhileTheFoldersAreRead_theDoorCloses_andStaysClosed() async throws {
        let (model, service) = try locked()
        await service.hold(.items)
        let unlocking = Task { await model.unlock(code: Self.code, warmsRecents: true) }
        await service.untilWaiting(at: .items)

        await model.leave().value
        XCTAssertEqual(model.door, .closed)
        await service.release(.items)
        _ = await unlocking.value

        XCTAssertEqual(model.door, .closed)
    }

    /// Garder, ou ouvrir un dossier, ne précharge rien : le code accepté, le coffre est prêt.
    func test_unlock_withNothingToRead_theDoorOpensWhileTheStateIsReadAgain() async throws {
        let (model, service) = try locked()
        await service.hold(.status)

        let unlocking = Task { await model.unlock(code: Self.code) }
        await service.untilWaiting(at: .status)

        XCTAssertEqual(model.door, .opening(1))
        await service.release(.status)
        _ = await unlocking.value
    }

    func test_codePadAppeared_aDoorLeftOpenByThePreviousCode_closes() async throws {
        let (model, _) = try locked()
        _ = await model.unlock(code: Self.code)
        XCTAssertEqual(model.door, .opening(1))

        model.codePadAppeared()

        XCTAssertEqual(model.door, .closed)
    }

    // MARK: - Chaque code a sa porte

    /// Garder un média d'un dossier à code propre : le coffre ouvert, le pavé du dossier paraît AVANT la fin de la
    /// relecture de l'état. Son code n'est pas saisi : la porte y est fermée.
    func test_folderCode_shownWhileTheVaultFinishesOpening_hasAClosedDoor() async throws {
        let (model, service) = try locked(ownCode: [.image])
        await service.hold(.status)
        let unlocking = Task { await model.unlock(code: Self.code) }
        await service.untilWaiting(at: .status)
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: model.isOpen, settingUp: model.setupInProgress, pending: [.image], readable: model.isReadable),
                       .categoryCode(.image))

        let screen = RenderedScreen(KernelUnlockView(model: model, info: model.lockInfo, category: .image, onCancel: {})
            .environment(\.scenePhase, .active))
        defer { screen.dismount() }

        XCTAssertTrue(screen.says(KernelVaultDoor.closed.spoken))
        XCTAssertFalse(screen.says(KernelVaultDoor.ajar.spoken))
        XCTAssertEqual(model.door(above: .image), .closed)
        XCTAssertEqual(model.door(above: nil), .opening(1), "le coffre, lui, est bien ouvert")
        await service.release(.status)
        _ = await unlocking.value
    }

    func test_folderCode_accepted_opensItsOwnDoor() async throws {
        let exportKey = Self.exportKey, masterKey = KernelCrypto.randomKey()
        let (model, service) = try locked(ownCode: [.image], masterKey: masterKey)
        _ = await model.unlock(code: Self.code)
        await service.serveCategoryGrant(try KernelPanelLockTests.grant(exportKey: exportKey, masterKey: masterKey, ownCode: [.image], target: "IMAGE"))

        _ = await model.unlock(code: Self.code, category: .image)

        XCTAssertEqual(model.door(above: .image), .opening(1))
        XCTAssertEqual(model.door(above: nil), .closed)
    }

    /// Le serveur accepte sans rendre la clé du dossier : rien ne s'ouvre, la porte non plus.
    func test_folderCode_acceptedWithoutItsKey_theDoorNeverMoves() async throws {
        let exportKey = Self.exportKey, masterKey = KernelCrypto.randomKey()
        let (model, service) = try locked(ownCode: [.image], masterKey: masterKey)
        _ = await model.unlock(code: Self.code)
        await service.serveCategoryGrant(try KernelPanelLockTests.grant(exportKey: exportKey, masterKey: masterKey, ownCode: [.audio], target: "AUDIO"))
        model.codePadAppeared()
        var seen: [KernelVaultDoor] = []
        let watching = model.$door.sink { seen.append($0) }
        defer { watching.cancel() }

        _ = await model.unlock(code: Self.code, category: .image)

        XCTAssertFalse(model.isReadable(.image))
        XCTAssertTrue(seen.allSatisfy { !$0.isAccepted })
        XCTAssertEqual(model.door, .closed)
    }

    // MARK: - La vibration du code (#25157)

    /// Rien ne vibre tant que la réponse n'est pas là ; l'impact doux accompagne la porte qui s'entrouvre.
    func test_codeHaptic_accepted_playsOnceWithTheDoor_neverBeforeTheAnswer() async throws {
        let (model, service) = try locked()
        await service.holdUnlockFinish()
        await service.hold(.items)
        let tape = HapticTape()
        let screen = codeScreen(KernelUnlockView(model: model, info: model.lockInfo, onCancel: {}), tape: tape)
        defer { screen.dismount() }

        try await enter("284917", on: screen)
        await service.untilUnlockFinishWaits()
        XCTAssertEqual(tape.played, [], "le code est parti, personne n'a répondu")

        await service.releaseUnlockFinish()
        await service.untilWaiting(at: .items)
        XCTAssertEqual(tape.played, [.soft])

        await service.release(.items)
        try await until("l'ouverture finie") { !model.isWorking }
        XCTAssertEqual(tape.played, [.soft], "un seul impact pour un code accepté")
    }

    func test_codeHaptic_refused_playsTheFailureAlone() async throws {
        let (model, service) = try locked()
        await service.rejectNextUnlock(with: try Self.failure())
        let tape = HapticTape()
        let screen = codeScreen(KernelUnlockView(model: model, info: model.lockInfo, onCancel: {}), tape: tape)
        defer { screen.dismount() }

        try await enter("284917", on: screen)
        try await until("le refus") { !tape.played.isEmpty }

        XCTAssertEqual(tape.played, [.error])
    }

    func test_codeHaptic_ofANewCode_playsForEachAcceptedCode_andTheFailureForARefusedOne() async throws {
        let tape = HapticTape()
        let screen = codeScreen(KernelNewCodeSheet(title: "Nouveau code") { _, _ in
            tape.playedWhenSaving = tape.played
            return true
        }, tape: tape)
        defer { screen.dismount() }

        try await enter("123456", on: screen)
        try await until("le refus") { tape.played == [.error] }
        try await enter("284917", on: screen)
        try await until("le premier code") { tape.played == [.error, .soft] }
        try await enter("284917", on: screen)
        try await until("le code posé") { tape.played == [.error, .soft, .soft] }

        XCTAssertEqual(tape.playedWhenSaving, [.error, .soft], "le code confirmé ne vibre qu'une fois posé")
    }

    /// La création : un code trivial et une confirmation qui diffère vibrent l'échec, les bons vibrent doucement.
    func test_codeHaptic_ofTheSetup_followsEachAnswer() async throws {
        let (model, _) = try locked()
        model.setupFlow.start()
        model.setupFlow.chooseKind(.digits)
        model.setupFlow.continueFromKind()
        let tape = HapticTape()
        let screen = codeScreen(KernelSetupView(model: model, onClose: {}), tape: tape)
        defer { screen.dismount() }

        for (code, answers) in [("123456", [.error]), ("284917", [.error, .soft]), ("284916", [.error, .soft, .error]),
                                ("284917", [.error, .soft, .error, .soft])] as [(String, [HapticSignature.Intent])] {
            try await enter(code, on: screen)
            try await until("la réponse à \(code)") { tape.played == answers }
            // Le pavé quitté s'efface : une touche ne se prend pas chez lui.
            try await Task.sleep(for: .milliseconds(600))
        }
        XCTAssertEqual(model.setupFlow.step, .consent)
    }

    /// Le code à lettres, que la création propose d'abord, répond de la même façon.
    func test_codeHaptic_ofTheSetup_withLetters_followsEachAnswer() async throws {
        let (model, _) = try locked()
        model.setupFlow.start()
        model.setupFlow.continueFromKind()
        model.setupFlow.draft = "tulipe-4-lune"
        let tape = HapticTape()
        let screen = codeScreen(KernelSetupView(model: model, onClose: {}), tape: tape)
        defer { screen.dismount() }

        XCTAssertTrue(screen.activate(labeled: KernelSetupCopy.continueLabel))
        try await until("le code accepté") { tape.played == [.soft] }
        for (typed, answers) in [("tulipe-5-lune", [.soft, .error]),
                                 ("tulipe-4-lune", [.soft, .error, .soft])] as [(String, [HapticSignature.Intent])] {
            // L'étape quittée s'efface : on n'écrit pas dans son champ.
            try await Task.sleep(for: .milliseconds(600))
            let field = try XCTUnwrap(KernelEraseTests.fields(in: screen.root.window ?? screen.root).last)
            field.becomeFirstResponder()
            field.insertText(typed)
            field.resignFirstResponder()
            try await Task.sleep(for: .milliseconds(200))
            XCTAssertTrue(screen.activate(labeled: KernelSetupCopy.continueLabel))
            try await until("la réponse à \(typed)") { tape.played == answers }
        }
        XCTAssertEqual(model.setupFlow.step, .consent)
    }

    @MainActor
    private final class HapticTape {
        nonisolated deinit {}
        var played: [HapticSignature.Intent] = []
        var playedWhenSaving: [HapticSignature.Intent] = []
    }

    private func codeScreen(_ content: some View, tape: HapticTape) -> RenderedScreen {
        RenderedScreen(content.environment(\.scenePhase, .active).environment(\.kernelCodeHaptic) { tape.played.append($0) })
    }

    private func enter(_ code: String, on screen: RenderedScreen) async throws {
        for key in code {
            XCTAssertTrue(screen.activate(labeled: String(key)), "la touche \(key) ne répond pas")
            try await Task.sleep(for: .milliseconds(60))
        }
    }

    private func until(_ what: String, _ condition: () -> Bool) async throws {
        for _ in 0..<250 where !condition() { try await Task.sleep(for: .milliseconds(20)) }
        XCTAssertTrue(condition(), what)
    }

    // MARK: - Le mouvement (#26080)

    /// Un code faux sur le vrai écran : le coffre bouge et revient à sa place ; animations réduites, il ne bouge pas.
    func test_wrongCode_theVaultShakes_unlessMotionIsReduced() async throws {
        for reduced in [false, true] {
            let (model, service) = try locked()
            await service.rejectNextUnlock(with: try Self.failure())
            let tape = HapticTape()
            let screen = codeScreen(KernelUnlockView(model: model, info: model.lockInfo, onCancel: {})
                .environment(\.meeshyForceReduceMotion, reduced), tape: tape)
            defer { screen.dismount() }
            try await Task.sleep(for: .milliseconds(300))
            let vault = try XCTUnwrap(screen.frame(labeled: KernelVaultDoor.closed.spoken)).insetBy(dx: -12, dy: 0)
            let rest = try pixels(screen, in: vault)

            try await enter("284917", on: screen)
            let frames = try await film(screen, in: vault, count: 90)

            XCTAssertEqual(tape.played, [.error], "le refus est arrivé pendant le film")
            XCTAssertEqual(frames.contains { Self.differs($0, rest) }, !reduced)
            XCTAssertFalse(Self.differs(try pixels(screen, in: vault), rest), "le coffre revient à sa place")
        }
    }

    /// Animations réduites : le coffre ouvert paraît en fondu, sans que la porte pivote. Une porte qui pivote passe
    /// au-dessus du coffre, là où ni le coffre fermé ni le coffre ouvert ne dessinent rien.
    func test_accepted_underReducedMotion_theOpenVaultFadesIn_withoutSwinging() async throws {
        let air = CGRect(x: 0, y: 0, width: 260, height: 68), whole = CGRect(x: 0, y: 0, width: 260, height: 260)
        for reduced in [false, true] {
            let bench = DoorBench()
            let screen = RenderedScreen(BenchedDoor(bench: bench).environment(\.meeshyForceReduceMotion, reduced), size: whole.size, hostSafeArea: false)
            defer { screen.dismount() }
            try await Task.sleep(for: .milliseconds(300))
            let closed = try (whole: pixels(screen, in: whole), air: pixels(screen, in: air))
            var passing = 0, swings = 0
            for _ in 0..<3 {
                bench.door = .opening(1)
                let frames = try await film(screen, in: whole, count: 40)
                let open = try (whole: pixels(screen, in: whole), air: pixels(screen, in: air))
                passing += frames.filter { Self.differs($0, closed.whole) && Self.differs($0, open.whole) }.count
                // `air` est le haut de l'image : ses lignes sont les premières.
                swings += frames.filter { Self.darkens($0, beyond: closed.air, and: open.air) }.count
                bench.door = .closed
                _ = try await film(screen, in: air, count: 40)
            }
            XCTAssertGreaterThan(passing, 0, "réduites \(reduced) : l'ouverture se voit passer")
            XCTAssertEqual(swings > 0, !reduced, "réduites \(reduced)")
        }
    }

    /// #26081 — le coffre ouvert porte une pastille par sorte gardée, dans sa couleur ; un coffre vide n'en montre aucune.
    func test_vaultArt_showsWhatIsKept_onlyWhenServed_andNeverEmpty() throws {
        for (served, filled) in [(true, 4), (false, 4), (true, 0)] {
            // Un coffre vide ne dessine aucun symbole : sans ce nom, l'arbre rendu serait muet.
            let screen = RenderedScreen(KernelVaultArt(side: 200, filled: filled, isClosed: false).environment(\.kernelHoldsKept, served)
                .frame(width: 400, height: 400).background(Color.white)
                .accessibilityElement(children: .ignore).accessibilityLabel(Text(verbatim: "coffre")),
                size: CGSize(width: 400, height: 400), hostSafeArea: false)
            defer { screen.dismount() }
            // `pixels` lit ce qui est déjà peint : on laisse passer un premier rendu.
            RunLoop.main.run(until: Date().addingTimeInterval(0.3))
            for folder in KernelKeptShelf.Folder.allCases {
                let place = KernelKeptDisc.offset(folder, side: 200)
                let image = try pixels(screen, in: CGRect(x: 200 + place.width - 30, y: 170, width: 60, height: 60))
                XCTAssertEqual(Self.count(of: KernelKeptLabel.tint(folder), in: image) > 60, served && filled > 0, "\(folder) \(served) \(filled)")
            }
        }
    }

    private static func count(of color: Color, in image: [UInt8]) -> Int {
        var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0
        UIColor(color).getRed(&red, green: &green, blue: &blue, alpha: nil)
        let wanted = [red, green, blue].map { Int(($0 * 255).rounded()) }
        return stride(from: 0, to: image.count, by: 4).count { start in
            (0..<3).allSatisfy { abs(Int(image[start + $0]) - wanted[$0]) <= tolerance }
        }
    }

    @MainActor
    private final class DoorBench: ObservableObject {
        nonisolated deinit {}
        @Published var door = KernelVaultDoor.closed
    }

    private struct BenchedDoor: View {
        @ObservedObject var bench: DoorBench

        var body: some View {
            KernelVaultDoorView(door: bench.door, side: 120).frame(width: 260, height: 260).background(Color.white)
        }
    }

    private func film(_ screen: RenderedScreen, in area: CGRect, count: Int) async throws -> [[UInt8]] {
        var frames: [[UInt8]] = []
        for _ in 0..<count {
            frames.append(try pixels(screen, in: area))
            try await Task.sleep(for: .milliseconds(20))
        }
        return frames
    }

    /// Ce que l'écran montre à cet instant, animation en cours comprise.
    private func pixels(_ screen: RenderedScreen, in area: CGRect) throws -> [UInt8] {
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        let view = screen.root
        let image = UIGraphicsImageRenderer(bounds: area.integral, format: format).image { _ in
            view.drawHierarchy(in: view.bounds, afterScreenUpdates: false)
        }
        let source = try XCTUnwrap(image.cgImage)
        let (width, height) = (source.width, source.height)
        var buffer = [UInt8](repeating: 0, count: width * height * 4)
        let isDrawn = buffer.withUnsafeMutableBytes { raw -> Bool in
            guard let context = CGContext(data: raw.baseAddress, width: width, height: height, bitsPerComponent: 8, bytesPerRow: width * 4,
                                          space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return false }
            context.draw(source, in: CGRect(x: 0, y: 0, width: width, height: height))
            return true
        }
        return try XCTUnwrap(isDrawn ? buffer : nil)
    }

    private static let tolerance = 16

    private static func differs(_ image: [UInt8], _ other: [UInt8]) -> Bool {
        guard image != other else { return false }
        return image.count != other.count || image.indices.contains { abs(Int(image[$0]) - Int(other[$0])) > tolerance }
    }

    /// Un point plus sombre que dans les deux états.
    private static func darkens(_ image: [UInt8], beyond one: [UInt8], and other: [UInt8]) -> Bool {
        zip(one, other).enumerated().contains { index, ends in Int(image[index]) + tolerance < Int(min(ends.0, ends.1)) }
    }

    // MARK: - La place

    func test_side_theVaultShrinksThenLeaves_beforeThePadDoes() {
        XCTAssertEqual(KernelVaultDoorLayout.side(in: CGSize(width: 402, height: 780), isAccessibilitySize: false), KernelVaultDoorLayout.largest)
        let small = KernelVaultDoorLayout.side(in: CGSize(width: 375, height: 580), isAccessibilitySize: false)
        XCTAssertNotNil(small)
        XCTAssertLessThan(small ?? .infinity, KernelVaultDoorLayout.largest)
        XCTAssertNil(KernelVaultDoorLayout.side(in: CGSize(width: 375, height: 500), isAccessibilitySize: false))
        XCTAssertNil(KernelVaultDoorLayout.side(in: CGSize(width: 402, height: 780), isAccessibilitySize: true))
    }

    func test_side_whateverTheHeight_theVaultLeavesThePadItsComfortableKeys() {
        for height in stride(from: CGFloat(300), through: 900, by: 20) {
            guard let side = KernelVaultDoorLayout.side(in: CGSize(width: 402, height: height), isAccessibilitySize: false) else { continue }
            let pad = CGSize(width: 402, height: height - side - KernelVaultDoorLayout.margin(side: side) - KernelVaultDoorLayout.spacing)
            XCTAssertGreaterThanOrEqual(KernelPinPadLook.keySide(in: pad), KernelVaultDoorLayout.comfortableKey - 0.01, "\(height)")
            XCTAssertEqual(KernelVaultDoorLayout.padHeight(in: height, below: side), pad.height, accuracy: 0.01, "\(height)")
        }
        XCTAssertEqual(KernelVaultDoorLayout.padHeight(in: 400, below: nil), 400)
    }

    /// Sur la feuille « Ajouter au Kernel » d'un grand iPhone, un petit coffre tient au-dessus du pavé.
    func test_side_inTheKeepSheet_aSmallVaultFits() throws {
        let side = try XCTUnwrap(KernelVaultDoorLayout.side(in: CGSize(width: 362, height: 545), isAccessibilitySize: false))
        XCTAssertGreaterThanOrEqual(side, KernelVaultDoorLayout.smallest)
        XCTAssertLessThan(side, KernelVaultDoorLayout.largest)
    }

    /// Un code alphanumérique n'a pas de touches (#26080) : au-dessus du clavier, le coffre prend la place qu'elles auraient eue.
    func test_side_anAlphanumericCode_leavesTheVaultTheRoomOfTheKeys() throws {
        let overTheKeyboard = CGSize(width: 402, height: 440)
        XCTAssertNil(KernelVaultDoorLayout.side(in: overTheKeyboard, isAccessibilitySize: false))
        let side = try XCTUnwrap(KernelVaultDoorLayout.side(in: overTheKeyboard, isAccessibilitySize: false, kind: .alphanumeric))
        XCTAssertGreaterThanOrEqual(side, KernelVaultDoorLayout.smallest)
        XCTAssertNil(KernelVaultDoorLayout.side(in: overTheKeyboard, isAccessibilitySize: true, kind: .alphanumeric))
        XCTAssertNil(KernelVaultDoorLayout.side(in: CGSize(width: 375, height: 300), isAccessibilitySize: false, kind: .alphanumeric), "le champ passe d'abord")
    }

    /// À aucun moment de sa course la porte ne sort de l'air gardé au-dessus du coffre (projection de son angle arrondi).
    func test_margin_holdsTheDoorAllTheWay() {
        let side = KernelVaultDoorLayout.largest
        for degrees in stride(from: 0.0, through: 108, by: 4) {
            for turn in stride(from: 0.0, through: 90, by: 5) {
                let corner = KernelVaultArt.corner, angle = turn * .pi / 180
                let height = 0.5 - corner + corner * CGFloat(sin(angle))
                let reach = 1 - corner + corner * CGFloat(cos(angle))
                let projected = height / (1 - KernelVaultArt.perspective * reach * CGFloat(sin(degrees * .pi / 180)))
                XCTAssertLessThanOrEqual((projected - 0.5) * side, KernelVaultDoorLayout.margin(side: side), "\(degrees) \(turn)")
            }
        }
    }

    func test_spoken_eachStateIsSaid() {
        XCTAssertEqual(Set([KernelVaultDoor.closed, .checking, .ajar].map(\.spoken)).count, 3)
        XCTAssertEqual(KernelVaultDoor.ajar.spoken, KernelVaultDoor.opening(0.5).spoken)
    }

    // MARK: - Fabriques

    private func locked() throws -> (KernelVaultModel, MockKernelService) {
        let exportKey = Data((0..<64).map { UInt8($0) })
        let grant = try KernelVaultModelTests.grant(exportKey: exportKey, masterKey: KernelCrypto.randomKey(), categoryKey: KernelCrypto.randomKey())
        let service = MockKernelService(status: try KernelVaultModelTests.status(failures: 0, before: 3), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private static let exportKey = Data((0..<64).map { UInt8($0) })

    private func locked(ownCode: Set<KernelCategory>, masterKey: SymmetricKey = KernelCrypto.randomKey()) throws -> (KernelVaultModel, MockKernelService) {
        let grant = try KernelPanelLockTests.grant(exportKey: Self.exportKey, masterKey: masterKey, ownCode: ownCode, target: "VAULT")
        let service = MockKernelService(status: try KernelPanelLockTests.status(ownCode: ownCode), grant: grant)
        let model = KernelVaultModel(service: service, opaque: MockKernelOpaque(exportKey: Self.exportKey.base64URLEncodedKernel()),
                                     backgroundTasks: RecordingBackgroundTasks())
        return (model, service)
    }

    private static func failure() throws -> KernelUnlockFailure {
        try MeeshyCoders.decoder(.api).decode(KernelUnlockFailure.self, from: Data("""
        {"consecutiveFailures":1,"destroyed":false,"attemptsBeforeNextConsequence":2,"nextFailureDestroys":false}
        """.utf8))
    }
}
