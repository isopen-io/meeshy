import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Garder une scène depuis l'onglet Meeshy** (#22451, K4 · D) : l'appui long
/// sur une tuile offre « Ajouter au Kernel », G4 demande « toute la publication
/// ou ce média », la catégorie se déduit du type sans question (retour porteur
/// § 19), le code est demandé si le Kernel ou la catégorie sont fermés, puis la
/// garde part sans autre toucher, et le toast dit où c'est rangé avec « Ouvrir ».
@MainActor
final class KernelKeepSceneTests: XCTestCase {

    private func media(_ id: String, post: String = "6b1644909fd87cfd63065160", type: String = "STORY",
                       index: Int = 0, count: Int = 1, mime: String = "image/jpeg",
                       name: String? = nil, extraOrigin: String = "") throws -> KernelService.SceneMedia {
        let original = name.map { "\"\($0)\"" } ?? "null"
        let json = """
        {"id":"\(id)","mimeType":"\(mime)","fileUrl":"/api/v1/attachments/file/\(id)","thumbnailUrl":null,"thumbHash":null,
         "width":null,"height":null,"duration":null,"fileSize":null,"originalName":\(original),
         "origin":{"postId":"\(post)","type":"\(type)","createdAt":"2026-12-02T10:00:00Z",
                   "mediaIndex":\(index),"mediaCount":\(count)\(extraOrigin)}}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        return try decoder.decode(KernelService.SceneMedia.self, from: Data(json.utf8))
    }

    private func section(_ items: [KernelService.SceneMedia]) -> MeeshySpaceSection {
        MeeshySpaceSections.group(items)[0]
    }

    // MARK: - Ce que la tuile offre

    func test_scene_singleMediaStory_keepsItWithoutAsking() throws {
        let photo = try media("m1", name: "plage.jpg")
        let keep = try XCTUnwrap(PublicationKernelKeep.scene(section([photo]), shown: photo, authorUsername: "awa"))
        XCTAssertFalse(keep.asksFirst)
        XCTAssertEqual(keep.whole.count, 1)
        XCTAssertEqual(keep.requests(for: .whole).first?.remoteURLString, "/api/v1/attachments/file/m1")
        XCTAssertEqual(keep.whole.first?.fileName, "plage.jpg")
        XCTAssertEqual(keep.whole.first?.authorUsername, "awa")
    }

    func test_scene_threeMediaPost_touchedSecond_asksWholeOrThisOne() throws {
        let items = [
            try media("m1", type: "POST", index: 0, count: 3, mime: "image/jpeg"),
            try media("m2", type: "POST", index: 1, count: 3, mime: "video/mp4"),
            try media("m3", type: "POST", index: 2, count: 3, mime: "audio/mp4"),
        ]
        let keep = try XCTUnwrap(PublicationKernelKeep.scene(section(items), shown: items[1], authorUsername: "awa"))
        XCTAssertTrue(keep.asksFirst)
        XCTAssertEqual(keep.shownPosition, 2)
        XCTAssertEqual(keep.whole.map(\.kind), [.image, .video, .audio], "la catégorie se déduit du type")
        XCTAssertEqual(keep.requests(for: .shown).map(\.remoteURLString), ["/api/v1/attachments/file/m2"])
    }

    func test_scene_copyOfAnotherOnesStory_offersNothing() throws {
        let copy = try media("m1", extraOrigin: #","copiesEphemeralSource":true"#)
        XCTAssertTrue(copy.origin.copiesAnotherOnesWork)
        XCTAssertNil(PublicationKernelKeep.scene(section([copy]), shown: copy, authorUsername: "awa"))
    }

    func test_scene_olderGatewayWithoutTheMarker_isTheViewersOwnWork() throws {
        XCTAssertFalse(try media("m1").origin.copiesAnotherOnesWork)
    }

    func test_keepableScenes_indexesByPost_withoutCopiesNorEmptySections() throws {
        let own = try media("m1", post: "6b1644909fd87cfd63065160")
        let copy = try media("m2", post: "6b1644909fd87cfd63065161", extraOrigin: #","copiesEphemeralSource":true"#)
        let months = MeeshySpaceSections.months([own, copy])
        let index = PublicationKernelKeep.keepableScenes(months)
        XCTAssertEqual(Set(index.keys), ["6b1644909fd87cfd63065160"])
        XCTAssertEqual(index["6b1644909fd87cfd63065160"]?.items.map(\.id), ["m1"])
    }

    func test_keepOrAsk_sceneWithSeveralMedia_asksG4_insteadOfAnotherMenu() throws {
        let items = [
            try media("m1", type: "POST", index: 0, count: 2),
            try media("m2", type: "POST", index: 1, count: 2),
        ]
        let keep = try XCTUnwrap(PublicationKernelKeep.scene(section(items), shown: items[1], authorUsername: "awa"))
        let coordinator = MediaSaveCoordinator(exitGate: .open)
        coordinator.keepOrAsk(keep)
        XCTAssertEqual(coordinator.pendingKernelChoice, keep)
        XCTAssertNil(coordinator.kernelBatch)
    }

    // MARK: - G6 : ce que la feuille montre

    private let allReadable: (KernelCategory) -> Bool = { _ in true }

    func test_stage_openKernel_everyCategoryReadable_keeps() {
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: true, settingUp: false, pending: [.image], readable: allReadable), .keep)
    }

    func test_stage_categoryWithItsOwnCode_asksThatCode_neverAnEndlessRetry() {
        let stage = KernelKeepStage.resolve(isOpen: true, settingUp: false, pending: [.image, .video],
                                            readable: { $0 != .video })
        XCTAssertEqual(stage, .categoryCode(.video))
    }

    func test_stage_alreadyKeptItems_doNotAskTheirCodeAgain() {
        let pendingAfterOne = Array([KernelCategory.video, .image].dropFirst(1))
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: true, settingUp: false, pending: pendingAfterOne,
                                               readable: { $0 != .video }), .keep)
    }

    func test_stage_closedOrSettingUp_showsTheKernel() {
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: false, settingUp: false, pending: [.image], readable: allReadable), .vault)
        XCTAssertEqual(KernelKeepStage.resolve(isOpen: true, settingUp: true, pending: [.image], readable: allReadable), .vault)
    }

    // MARK: - Un toucher garde : l'essai survit au rendu

    @MainActor
    private final class Probe {
        var runs = 0
        var cancelledAtResume: Bool?
        var gate: CheckedContinuation<Void, Never>?
    }

    private func suspendingRun(_ probe: Probe) -> @MainActor () async -> Void {
        {
            probe.runs += 1
            await withCheckedContinuation { probe.gate = $0 }
            probe.cancelledAtResume = Task.isCancelled
        }
    }

    private func waitUntilSuspended(_ probe: Probe) async {
        for _ in 0..<200 where probe.gate == nil { await Task.yield() }
    }

    func test_autoStart_callerTaskCancelledWhileSuspended_keepRunsToItsEnd() async {
        let launcher = KernelKeepLauncher()
        let probe = Probe()
        let caller = Task { @MainActor in launcher.autoStart(when: .keep, suspendingRun(probe)) }
        await caller.value
        await waitUntilSuspended(probe)
        caller.cancel()
        launcher.autoStart(when: .keep, suspendingRun(probe))
        launcher.autoStart(when: .vault, suspendingRun(probe))
        probe.gate?.resume()
        await launcher.finished()
        XCTAssertEqual(probe.runs, 1, "un nouveau rendu ne relance ni n'annule l'essai en vol")
        XCTAssertEqual(probe.cancelledAtResume, false, "la garde n'est jamais annulée par l'identité d'une tâche de vue")
        XCTAssertTrue(launcher.attempted)
    }

    func test_autoStart_neverWhileClosed_andNeverTwiceAfterAnAttempt() async {
        let launcher = KernelKeepLauncher()
        let probe = Probe()
        launcher.autoStart(when: .vault, suspendingRun(probe))
        launcher.autoStart(when: .categoryCode(.image), suspendingRun(probe))
        XCTAssertEqual(probe.runs, 0)
        launcher.autoStart(when: .keep, suspendingRun(probe))
        await waitUntilSuspended(probe)
        probe.gate?.resume()
        await launcher.finished()
        probe.gate = nil
        launcher.autoStart(when: .keep, suspendingRun(probe))
        XCTAssertEqual(probe.runs, 1, "un échec ne se relance pas tout seul : « Réessayer » le fait")
    }

    func test_retry_afterAFailedAttempt_runsAgain() async {
        let launcher = KernelKeepLauncher()
        let probe = Probe()
        launcher.autoStart(when: .keep, suspendingRun(probe))
        await waitUntilSuspended(probe)
        probe.gate?.resume()
        await launcher.finished()
        probe.gate = nil
        launcher.retry(suspendingRun(probe))
        await waitUntilSuspended(probe)
        probe.gate?.resume()
        await launcher.finished()
        XCTAssertEqual(probe.runs, 2)
    }

    func test_stop_whenTheSheetCloses_cancelsTheRun() async {
        let launcher = KernelKeepLauncher()
        let probe = Probe()
        launcher.autoStart(when: .keep, suspendingRun(probe))
        await waitUntilSuspended(probe)
        let gate = probe.gate
        launcher.stop()
        gate?.resume()
        for _ in 0..<200 where probe.cancelledAtResume == nil { await Task.yield() }
        XCTAssertEqual(probe.cancelledAtResume, true, "fermer la feuille, c'est sortir du Kernel")
    }

    func test_retry_afterAStoppedRunEndsLate_aThirdTapNeverRunsInParallel() async {
        let launcher = KernelKeepLauncher()
        let first = Probe()
        launcher.autoStart(when: .keep, suspendingRun(first))
        await waitUntilSuspended(first)
        launcher.stop()
        let second = Probe()
        launcher.retry(suspendingRun(second))
        await waitUntilSuspended(second)

        first.gate?.resume()
        for _ in 0..<200 where first.cancelledAtResume == nil { await Task.yield() }
        for _ in 0..<50 { await Task.yield() }
        let third = Probe()
        launcher.retry(suspendingRun(third))
        for _ in 0..<50 { await Task.yield() }

        XCTAssertEqual(third.runs, 0, "la fin tardive de l'essai coupé ne libère pas la place de l'essai en vol")
        second.gate?.resume()
        third.gate?.resume()
        await launcher.finished()
    }

    // MARK: - G7 : une garde interrompue le DIT

    func test_failureReason_noVaultError_saysYouLeftTheKernel_notUnavailable() {
        XCTAssertEqual(KernelKeepCopy.reason(lastError: nil), KernelKeepCopy.interrupted)
        XCTAssertNotEqual(KernelKeepCopy.reason(lastError: nil), KernelVaultModel.message(for: KernelServiceError.unavailable))
    }

    func test_failureReason_aVaultError_isShownAsIs() {
        XCTAssertEqual(KernelKeepCopy.reason(lastError: "Refusé"), "Refusé")
    }

    func test_closedWhileKeeping_saysItStopped_withWhatIsAlreadyKept() {
        XCTAssertEqual(KernelKeepCopy.closedWhileKeeping(isKeeping: true, kept: 1, of: 3),
                       KernelKeepCopy.failure(KernelKeepCopy.interrupted, kept: 1, of: 3))
        XCTAssertNil(KernelKeepCopy.closedWhileKeeping(isKeeping: false, kept: 3, of: 3), "fermer après la garde ne dit rien")
    }

    func test_unlockTitle_inTheKeepSheet_namesTheCode() {
        XCTAssertEqual(KernelUnlockView.title(category: nil, forKeeping: true), String(localized: "kernel.unlock.title.keep"))
        XCTAssertNotEqual(KernelUnlockView.title(category: nil, forKeeping: true), KernelUnlockView.title(category: nil))
        XCTAssertEqual(KernelUnlockView.title(category: .video, forKeeping: true), KernelUnlockView.title(category: .video))
    }

    // MARK: - L'appui long suit le verdict APPRIS du serveur

    func test_sceneKeep_followsTheVerdictLearntAfterOpening() {
        XCTAssertFalse(SceneSourceView.offersKeep(kernelVerdict: .unknown, hasClient: true, isRegistered: true))
        XCTAssertTrue(SceneSourceView.offersKeep(kernelVerdict: .served, hasClient: true, isRegistered: true))
    }

    func test_sceneKeep_guestOrNoClient_neverOffers() {
        XCTAssertFalse(SceneSourceView.offersKeep(kernelVerdict: .served, hasClient: true, isRegistered: false))
        XCTAssertFalse(SceneSourceView.offersKeep(kernelVerdict: .served, hasClient: false, isRegistered: true))
    }

    // MARK: - « Gardé dans … · Ouvrir »

    func test_keptToast_namesTheCategory_andOffersOpen() {
        let toast = KernelKeepCopy.keptToast(in: .image)
        XCTAssertEqual(toast.actionLabel, KernelKeepCopy.open)
        XCTAssertTrue(toast.isTappable)
        XCTAssertEqual(toast.message, KernelKeepCopy.kept(in: .image))
        XCTAssertEqual(toast.spokenLabel, "\(KernelKeepCopy.kept(in: .image)), \(KernelKeepCopy.open)")
    }

    func test_keptToast_forSeveralMedia_offersOpenToo() {
        let toast = KernelKeepCopy.keptToast(count: 3)
        XCTAssertEqual(toast.message, KernelKeepCopy.kept(count: 3))
        XCTAssertEqual(toast.actionLabel, KernelKeepCopy.open)
    }

    /// La feuille modale « Sources » est retirée (#22456, écran F) : l'espace
    /// Meeshy vit en ligne dans le panneau, la racine y montre seule ses toasts
    /// (un seul « Gardé dans … »), et aucun hôte ne la présente plus.
    func test_sourcesSheet_isRetired_noModalPresentationAndNoOwnToastHost() throws {
        let app = URL(fileURLWithPath: #filePath).deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().appendingPathComponent("Meeshy/Features")
        func read(_ path: String) throws -> String {
            try String(contentsOf: app.appendingPathComponent(path), encoding: .utf8)
        }
        let space = try read("Kernel/SourcesSheet.swift")
        XCTAssertFalse(space.contains("NavigationStack"), "l'espace Meeshy n'a plus de barre de feuille")
        XCTAssertFalse(space.contains("feedbackToastOverlay"), "la racine montre déjà le toast")
        XCTAssertFalse(space.contains("var inline"), "un seul montage : en ligne")
        for host in ["Main/Views/ConversationLayers/ConversationComposerLayers.swift",
                     "Main/Views/ConversationView+Composer.swift",
                     "Main/Views/ConversationComposerState.swift",
                     "Main/Components/UniversalComposerBar.swift",
                     "Main/Components/UniversalComposerBar+Attachments.swift"] {
            let source = try read(host)
            XCTAssertFalse(source.contains("showSourcesSheet"), "\(host) présente encore la feuille Sources")
            XCTAssertFalse(source.contains("onSourcesRequest"), "\(host) câble encore la porte Sources")
        }
    }

    // MARK: - « Ouvrir » suit la scène de SA fenêtre, jamais l'application

    func test_scenePhaseTracker_sceneGoesToBackgroundWhileTheAppStaysActive_blursTheKernel() {
        let center = NotificationCenter()
        let kernelWindow = NSObject()
        let otherWindow = NSObject()
        let tracker = KernelScenePhaseTracker(center: center)
        tracker.attach(to: kernelWindow, initial: .active)
        XCTAssertFalse(KernelPrivacyShield.blurs(phase: tracker.phase, captured: false))

        center.post(name: UIApplication.didBecomeActiveNotification, object: nil)
        center.post(name: UIScene.didActivateNotification, object: otherWindow)
        center.post(name: UIScene.didEnterBackgroundNotification, object: kernelWindow)

        XCTAssertEqual(tracker.phase, .background, "l'application reste active, la fenêtre du Kernel, elle, est partie")
        XCTAssertTrue(KernelPrivacyShield.blurs(phase: tracker.phase, captured: false))
    }

    func test_scenePhaseTracker_anotherWindowLeaves_keepsTheKernelOpen() {
        let center = NotificationCenter()
        let kernelWindow = NSObject()
        let tracker = KernelScenePhaseTracker(center: center)
        tracker.attach(to: kernelWindow, initial: .active)

        center.post(name: UIScene.didEnterBackgroundNotification, object: NSObject())
        center.post(name: UIApplication.didEnterBackgroundNotification, object: nil)

        XCTAssertEqual(tracker.phase, .active)
    }

    func test_scenePhaseTracker_theWindowComesBack_liftsTheShield() {
        let center = NotificationCenter()
        let kernelWindow = NSObject()
        let tracker = KernelScenePhaseTracker(center: center)
        tracker.attach(to: kernelWindow, initial: .background)

        center.post(name: UIScene.willEnterForegroundNotification, object: kernelWindow)
        XCTAssertEqual(tracker.phase, .inactive)
        center.post(name: UIScene.didActivateNotification, object: kernelWindow)
        XCTAssertEqual(tracker.phase, .active)
        center.post(name: UIScene.willDeactivateNotification, object: kernelWindow)
        XCTAssertEqual(tracker.phase, .inactive)
    }

    func test_scenePhaseTracker_beforeAWindow_staysBlurred() {
        XCTAssertTrue(KernelPrivacyShield.blurs(phase: KernelScenePhaseTracker(center: NotificationCenter()).phase, captured: false))
    }

    func test_scenePhaseTracker_readsTheSceneActivationState() {
        XCTAssertEqual(KernelScenePhaseTracker.phase(of: .foregroundActive), .active)
        XCTAssertEqual(KernelScenePhaseTracker.phase(of: .foregroundInactive), .inactive)
        XCTAssertEqual(KernelScenePhaseTracker.phase(of: .background), .background)
        XCTAssertEqual(KernelScenePhaseTracker.phase(of: .unattached), .background)
    }

    func test_privacyShield_captureBlursEvenWhenActive() {
        XCTAssertTrue(KernelPrivacyShield.blurs(phase: .active, captured: true))
    }

    func test_plainToast_speaksItsMessageAlone() {
        XCTAssertEqual(FeedbackToast(message: "Enregistré", type: .success).spokenLabel, "Enregistré")
    }
}
