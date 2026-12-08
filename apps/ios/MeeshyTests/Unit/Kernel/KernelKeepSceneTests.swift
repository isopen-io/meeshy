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

    func test_sourcesToasts_inlineInThePanel_leaveThemToTheRoot_onceOnScreen() {
        XCTAssertFalse(SourcesSheet.hostsItsOwnToasts(inline: true), "la racine montre déjà le toast : un seul « Gardé dans … »")
        XCTAssertTrue(SourcesSheet.hostsItsOwnToasts(inline: false), "en feuille, la racine est dessous")
    }

    func test_hostedScenePhase_followsTheApplication_soTheShieldLiftsWhenActive() {
        XCTAssertEqual(KernelHostedScenePhase<EmptyView>.phase(of: .active), .active)
        XCTAssertEqual(KernelHostedScenePhase<EmptyView>.phase(of: .inactive), .inactive)
        XCTAssertEqual(KernelHostedScenePhase<EmptyView>.phase(of: .background), .background)
    }

    func test_plainToast_speaksItsMessageAlone() {
        XCTAssertEqual(FeedbackToast(message: "Enregistré", type: .success).spokenLabel, "Enregistré")
    }
}
