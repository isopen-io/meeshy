import XCTest
@testable import Meeshy

/// #24336 — rouvrir un appel réduit ne passe jamais par un cadre noir. La vignette et l'écran d'appel
/// montrent l'autre par le MÊME rendu (sa vue Metal déjà alimentée) : l'écran qui arrive le prend à sa
/// montée, au lieu de monter une vue neuve, vide jusqu'à sa première image. Au retour vers la vignette,
/// l'écran qui part le garde jusqu'à son retrait, puis le remet à la vignette qui l'attend.
@MainActor
final class CallReopenRendererTests: XCTestCase {

    // MARK: - Le rendu passe d'un hôte à l'autre sans cadre vide

    func test_reopen_theArrivingCallScreen_getsTheVignettesAlreadyFedRenderer() {
        let pool = CallVideoRendererPool<UIView>()
        let fed = pool.lend(CallReopenRenderer.key) { UIView() }
        let vignette = UIView()
        vignette.addSubview(fed)
        let callScreen = UIView()
        callScreen.addSubview(pool.lend(CallReopenRenderer.key) { UIView() })
        XCTAssertTrue(fed.superview === callScreen, "l'écran qui arrive montre l'image déjà rendue, jamais une vue neuve")
        XCTAssertFalse(pool.isOrphaned(CallReopenRenderer.key, leaving: vignette), "la vignette qui part ne la libère pas")
    }

    func test_contraction_theWaitingVignette_receivesTheRenderer_whenTheCallScreenLeaves() {
        let pool = CallVideoRendererPool<UIView>()
        let fed = pool.lend(CallReopenRenderer.key) { UIView() }
        let callScreen = UIView()
        callScreen.addSubview(fed)
        let vignette = UIView()
        pool.wait(CallReopenRenderer.key, in: vignette)
        XCTAssertTrue(fed.superview === callScreen, "l'écran qui se contracte garde l'image jusqu'à son retrait")
        XCTAssertTrue(pool.handOff(CallReopenRenderer.key, leaving: callScreen))
        XCTAssertTrue(fed.superview === vignette, "la vignette la reçoit au retrait, sans intervalle vide")
        XCTAssertFalse(pool.handOff(CallReopenRenderer.key, leaving: vignette), "plus personne n'attend : le dernier hôte libère")
    }

    func test_aWaitingHostThatLeft_receivesNothing() {
        let pool = CallVideoRendererPool<UIView>()
        let fed = pool.lend(CallReopenRenderer.key) { UIView() }
        let callScreen = UIView()
        callScreen.addSubview(fed)
        let vignette = UIView()
        pool.wait(CallReopenRenderer.key, in: vignette)
        pool.stopWaiting(CallReopenRenderer.key, in: vignette)
        XCTAssertFalse(pool.handOff(CallReopenRenderer.key, leaving: callScreen))
        XCTAssertTrue(fed.superview === callScreen)
    }

    // MARK: - Câblage

    func test_vignette_showsThePeer_throughTheSharedRenderer() throws {
        let face = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallDockMorphFace.swift"))
        XCTAssertTrue(face.contains("rendererKey: CallReopenRenderer.key"), "la vignette ne monte pas sa propre vue vidéo")
        let visual = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallParticipantVisual.swift"))
        XCTAssertTrue(visual.contains("rendererKey: rendererKey"), "la clé descend jusqu'au rendu")
        XCTAssertTrue(visual.contains("takesOver: false"), "la vignette attend que l'écran d'appel rende le rendu")
    }

    func test_callScreen_takesThePeersRenderer_atItsMount() throws {
        let connected = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Views/CallView+Connected.swift", alsoIncluding: ["Meeshy/Features/Call/Views/CallView+AudioStage.swift"]))
        XCTAssertTrue(
            connected.contains("CallVideoView(track: callManager.remoteVideoTrack, contentMode: contentMode, rendererKey: CallReopenRenderer.key)"),
            "l'écran qui arrive reprend la vue déjà alimentée : aucun cadre vide pendant le déploiement"
        )
    }
}
