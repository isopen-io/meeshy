import XCTest
@testable import Meeshy

/// #24288 — l'émetteur de l'appelé n'a d'`encodings` qu'une fois la réponse posée : appliqué avant, le débit Opus,
/// la priorité réseau et le plafond vidéo tombaient dans le vide (« NOT applied »). L'appelé les applique après
/// `setLocalDescription(answer)`. Garde de source : `RTCPeerConnection` ne s'exerce pas en unitaire.
final class P2PWebRTCClientAnswererEncodingTests: XCTestCase {

    private func negotiation() throws -> String {
        AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/WebRTC/P2PWebRTCClient+Negotiation.swift"))
    }

    private func slice(_ src: String, from start: String, to end: String) throws -> String {
        let s = try XCTUnwrap(src.range(of: start), "marqueur absent : \(start)")
        let e = try XCTUnwrap(src.range(of: end, range: s.upperBound..<src.endIndex), "marqueur absent : \(end)")
        return String(src[s.lowerBound..<e.lowerBound])
    }

    func test_theAnswerer_appliesItsEncodings_afterTheAnswerIsSet() throws {
        let body = try slice(try negotiation(), from: "func createAnswer(for offer: SessionDescription)", to: "func setRemoteAnswer(")
        let set = try XCTUnwrap(body.range(of: "try await mungeAndSetLocal(sdp, type: .answer, on: pc)"))
        let apply = try XCTUnwrap(body.range(of: "applyAnswererEncodings()", range: set.upperBound..<body.endIndex),
                                  "les encodages de l'appelé s'appliquent APRÈS la réponse")
        XCTAssertLessThan(set.lowerBound, apply.lowerBound)
    }

    func test_attachingTheTracks_leavesTheEncodingsForLater() throws {
        let attach = try slice(try negotiation(), from: "func attachAnswererTracks(on pc: RTCPeerConnection)", to: "func forceSendRecv(")
        XCTAssertTrue(attach.contains("applyAudioCodecPreferences(audioTransceiver: transceiver, includeBitrate: false)"))
        XCTAssertFalse(attach.contains("applyVideoEncoding()"))
        let apply = try slice(try negotiation(), from: "func applyAnswererEncodings()", to: "\n    }")
        XCTAssertTrue(apply.contains("WebRTCCodecPreferences.applyAudioBitrateRange(to:"))
        XCTAssertTrue(apply.contains("applyVideoEncoding()"))
    }
}
