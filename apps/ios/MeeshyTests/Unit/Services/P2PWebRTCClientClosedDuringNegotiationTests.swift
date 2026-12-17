import XCTest
@testable import Meeshy

/// #24257 — après un échec ICE, l'autre côté relance une offre ; si l'appel se termine pendant que `createAnswer`
/// attend `setRemoteDescription`, `disconnect()` a déjà retiré la connexion et la ferme sur la file du moteur.
/// Reprendre ensuite sur le `pc` capturé (pistes attachées, description locale posée) déclenchait un RTC_CHECK de
/// libwebrtc : SIGABRT au raccroché. Chaque reprise après un `await` vérifie que la connexion est toujours la
/// courante et ouverte. Garde au niveau de la source : `RTCPeerConnection` ne s'exerce pas en unitaire.
final class P2PWebRTCClientClosedDuringNegotiationTests: XCTestCase {

    private func negotiation() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/WebRTC/P2PWebRTCClient+Negotiation.swift"))
    }

    private func slice(_ src: String, from start: String, to end: String) throws -> String {
        let s = try XCTUnwrap(src.range(of: start), "marqueur absent : \(start)")
        let e = try XCTUnwrap(src.range(of: end, range: s.upperBound..<src.endIndex), "marqueur absent : \(end)")
        return String(src[s.lowerBound..<e.lowerBound])
    }

    func test_theGuard_refusesAConnectionThatIsNoLongerCurrentOrIsClosed() throws {
        let guardBody = try slice(try negotiation(), from: "func ensureCurrent(_ pc: RTCPeerConnection) throws", to: "\n    }")
        XCTAssertTrue(guardBody.contains("peerConnection === pc"))
        XCTAssertTrue(guardBody.contains("pc.signalingState != .closed"))
        XCTAssertTrue(guardBody.contains("throw WebRTCError.noPeerConnection"))
    }

    func test_createAnswer_rechecksTheConnection_beforeAttachingTracks() throws {
        let body = try slice(try negotiation(), from: "func createAnswer(for offer: SessionDescription)", to: "func setRemoteAnswer(")
        let remote = try XCTUnwrap(body.range(of: "PeerConnectionAsync.setRemoteDescription(rtcOffer, on: pc)"))
        let check = try XCTUnwrap(body.range(of: "try ensureCurrent(pc)", range: remote.upperBound..<body.endIndex))
        let attach = try XCTUnwrap(body.range(of: "attachAnswererTracks(on: pc)"))
        XCTAssertLessThan(check.lowerBound, attach.lowerBound, "la connexion se revérifie AVANT d'y attacher les pistes")
    }

    func test_settingTheLocalDescription_rechecksTheConnection_afterCreatingIt() throws {
        let body = try slice(try negotiation(), from: "private func mungeAndSetLocal(", to: "Logger.webrtc.info(\"local")
        let check = try XCTUnwrap(body.range(of: "try ensureCurrent(pc)"))
        let set = try XCTUnwrap(body.range(of: "PeerConnectionAsync.setLocalDescription("))
        XCTAssertLessThan(check.lowerBound, set.lowerBound)
    }
}
