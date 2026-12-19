import XCTest
@testable import Meeshy

/// #24292 — un appelé qui décroche une vidéo sans caméra (simulateur, caméra refusée ou absente) annonçait sa caméra
/// coupée pendant la sonnerie : la passerelle refusait (`NOT_A_PARTICIPANT`) et l'appelant restait 12 s sur
/// « Connexion vidéo… ». L'annonce part une fois la réponse relayée, quand l'appelé est participant.
@MainActor
final class CallAnswerWithoutVideoAnnouncementTests: XCTestCase {

    private let videoOffer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\nm=video 9 UDP/TLS/RTP/SAVPF 96\r\na=sendrecv\r\n"
    private let audioOffer = "v=0\r\nm=audio 9 UDP/TLS/RTP/SAVPF 111\r\na=sendrecv\r\n"

    func test_aVideoOfferAnsweredWithoutCamera_announcesTheCameraOff() {
        XCTAssertTrue(CallAnswerWithoutVideo.peerShouldSeeCameraOff(offerSDP: videoOffer, hasLocalVideoTrack: false))
    }

    func test_aVideoOfferAnsweredWithTheCamera_announcesNothing() {
        XCTAssertFalse(CallAnswerWithoutVideo.peerShouldSeeCameraOff(offerSDP: videoOffer, hasLocalVideoTrack: true))
    }

    func test_anAudioOffer_announcesNothing() {
        XCTAssertFalse(CallAnswerWithoutVideo.peerShouldSeeCameraOff(offerSDP: audioOffer, hasLocalVideoTrack: false))
    }

    func test_theCalleeFallingBackDuringTheRinging_leavesTheAnnouncementToTheAnswer() throws {
        let fallback = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+VideoFallback.swift"))
        XCTAssertTrue(
            fallback.contains("if callState != .ringing(isOutgoing: false) { MessageSocketManager.shared.emitCallToggleVideo(callId: callId, enabled: false) }"),
            "pendant la sonnerie, l'appelé n'est pas participant : la passerelle refuserait l'annonce"
        )
    }

    func test_theAnnouncementLeaves_afterTheAnswerIsRelayed() throws {
        let answer = AppSourceGuard.stripComments(try AppSourceGuard.unit("Meeshy/Features/Call/Services/CallManager+Answer.swift"))
        let relay = try XCTUnwrap(answer.range(of: "await self.emitCallAnswer(callId: callId, toUserId: userId, sdp: answer)"))
        let announce = try XCTUnwrap(answer.range(of: "announceCameraOffIfNeeded(callId: callId, offer: remoteOffer)"))
        XCTAssertLessThan(relay.lowerBound, announce.lowerBound, "l'annonce part APRÈS la réponse : avant, l'appelé n'est pas participant")
    }
}
