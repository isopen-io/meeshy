import XCTest
@testable import Meeshy
import MeeshySDK
import MeeshyUI
import SwiftUI

/// **Garder une scène depuis l'onglet Meeshy** : l'appui long sur une tuile offre « Ajouter au Kernel », qui garde le lien de
/// la publication, quel que soit le média touché (#26059). Le code est demandé si le Kernel est fermé, puis la garde part sans
/// autre toucher, et le toast dit où c'est rangé avec « Ouvrir ».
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

    // MARK: - Ce que la tuile garde

    func test_scene_keepsTheLinkOfItsPublication_whateverTheMediaTouched() throws {
        let second = try media("m2", type: "POST", index: 1, count: 3, mime: "video/mp4")
        XCTAssertEqual(KernelPublicationMark(second, author: "awa"),
                       KernelPublicationMark(postId: "6b1644909fd87cfd63065160", type: "POST", author: "awa", excerpt: nil,
                                             date: second.origin.createdAt))
    }

    /// La copie de la story d'un autre est rangée sous moi : sa marque ne me nomme pas auteur.
    func test_scene_copyOfAnotherOnesStory_namesNoAuthor() throws {
        let copy = try media("m1", extraOrigin: ",\"copiesEphemeralSource\":true")
        let mine = try media("m2", extraOrigin: ",\"copiesEphemeralSource\":false")
        XCTAssertEqual(KernelPublicationMark(copy, author: "awa").author, "")
        XCTAssertEqual(KernelPublicationMark(mine, author: "awa").author, "awa")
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

    // MARK: - G7 : une garde interrompue le DIT

    func test_failureReason_noVaultError_saysYouLeftTheKernel_notUnavailable() {
        XCTAssertEqual(KernelKeepCopy.reason(lastError: nil), KernelKeepCopy.interrupted)
        XCTAssertNotEqual(KernelKeepCopy.reason(lastError: nil), KernelVaultModel.message(for: KernelServiceError.unavailable))
    }

    func test_failureReason_aVaultError_isShownAsIs() {
        XCTAssertEqual(KernelKeepCopy.reason(lastError: "Refusé"), "Refusé")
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
