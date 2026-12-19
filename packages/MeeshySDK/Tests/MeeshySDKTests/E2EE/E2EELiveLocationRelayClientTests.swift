import Foundation
import XCTest
@testable import MeeshyE2EE
@testable import MeeshySDK

/// **Le transport des points de position chiffrés (#24660, lot 3b-2)** contre le contrat de la passerelle
/// (`e2eeLiveLocationPointRequestSchema`, `E2EE_RELAY_FEATURES`). La sonde distingue « la passerelle ne relaie pas »
/// (404) de « on ne sait pas » (panne) : une panne n'éteint pas le partage pour la session.
final class E2EELiveLocationRelayClientTests: XCTestCase {
    private let conversation = "64f0c0ffee00000000000c01"
    private let points = "/api/v1/e2ee/conversations/64f0c0ffee00000000000c01/live-location/points"
    private let features = "/api/v1/e2ee/relay-features"
    private let bob = String(repeating: "b2", count: 12)

    private func request() -> E2EELiveLocationPointRequestBody {
        E2EELiveLocationPointRequestBody(
            senderDeviceId: 3, sealed: Data([0x33, 0x01, 0x02]),
            audience: E2EELiveLocationAudience(
                recipients: [E2EELiveLocationRecipient(userId: bob, deviceId: 1, registrationId: 11)], unapprovedOwnDevices: [7]
            )
        )
    }

    func test_relay_postsTheSealedPointAndItsDevices_andNothingElse() async throws {
        let api = MockE2EEAPIClient()
        api.respond("POST", points, json: #"{"success":true,"data":{"recipients":1}}"#)

        let receipt = try await E2EELiveLocationRelayClient(api: api).relay(request(), conversationId: conversation)

        XCTAssertEqual(receipt.recipients, 1)
        let body = try XCTUnwrap(api.sent.first?.body)
        let fields = try XCTUnwrap(JSONSerialization.jsonObject(with: Data(body.utf8)) as? [String: Any])
        XCTAssertEqual(Set(fields.keys), ["protocol", "senderDeviceId", "body", "recipients", "unapprovedOwnDevices"])
        XCTAssertEqual(fields["protocol"] as? String, E2EEWire.libsignalProtocol)
        XCTAssertEqual(fields["body"] as? String, Data([0x33, 0x01, 0x02]).base64EncodedString())
        XCTAssertEqual(fields["unapprovedOwnDevices"] as? [Int], [7])
        let recipients = try XCTUnwrap(fields["recipients"] as? [[String: Any]])
        XCTAssertEqual(recipients.first?["userId"] as? String, bob)
        XCTAssertEqual(recipients.first?["registrationId"] as? Int, 11)
    }

    func test_relay_aSesameRefusal_surfacesAsTheMismatch() async throws {
        let api = MockE2EEAPIClient()
        let mismatch = E2EEDevicesMismatch(missing: [E2EEDeviceRef(userId: bob, deviceId: 2)])
        api.fail("POST", points, with: MeeshyError.rejected(APIRejection(statusCode: 409, code: "E2EE_DEVICES_MISMATCH", message: "x", e2eeMismatch: mismatch)))

        do {
            _ = try await E2EELiveLocationRelayClient(api: api).relay(request(), conversationId: conversation)
            XCTFail("un 409 Sesame doit remonter")
        } catch let error as E2EEDevicesMismatch {
            XCTAssertEqual(error, mismatch)
        }
    }

    func test_relay_anyOtherRefusal_staysARefusal() async throws {
        let api = MockE2EEAPIClient()
        api.fail("POST", points, with: MeeshyError.rejected(APIRejection(statusCode: 400, code: "E2EE_ENVELOPES_INVALID", message: "x")))

        do {
            _ = try await E2EELiveLocationRelayClient(api: api).relay(request(), conversationId: conversation)
            XCTFail("un 400 doit remonter")
        } catch MeeshyError.rejected(let rejection) {
            XCTAssertEqual(rejection.statusCode, 400)
        }
    }

    func test_probe_aGatewayThatRelaysPoints_offersTheShare() async throws {
        let api = MockE2EEAPIClient()
        api.respond("GET", features, json: #"{"success":true,"data":{"liveLocationPoints":1}}"#)

        let availability = try await E2EELiveLocationRelayClient(api: api).probe()

        XCTAssertEqual(availability, .offered)
    }

    func test_probe_aGatewayThatAnswersWithoutTheFeature_doesNotOfferIt() async throws {
        let api = MockE2EEAPIClient()
        api.respond("GET", features, json: #"{"success":true,"data":{}}"#)

        let availability = try await E2EELiveLocationRelayClient(api: api).probe()

        XCTAssertEqual(availability, .notOffered)
    }

    func test_probe_anOlderGateway_404_doesNotOfferIt() async throws {
        let api = MockE2EEAPIClient()
        api.fail("GET", features, with: MeeshyError.rejected(APIRejection(statusCode: 404, message: "Not Found")))

        let availability = try await E2EELiveLocationRelayClient(api: api).probe()

        XCTAssertEqual(availability, .notOffered)
    }

    func test_probe_aNetworkFailure_isNotAnAnswer() async throws {
        let api = MockE2EEAPIClient()
        api.fail("GET", features, with: URLError(.notConnectedToInternet))

        do {
            _ = try await E2EELiveLocationRelayClient(api: api).probe()
            XCTFail("une panne ne dit pas que la passerelle ne relaie pas")
        } catch let error as URLError {
            XCTAssertEqual(error.code, .notConnectedToInternet)
        }
    }

    func test_probe_aServerError_isNotAnAnswer() async throws {
        let api = MockE2EEAPIClient()
        api.fail("GET", features, with: MeeshyError.rejected(APIRejection(statusCode: 503, message: "indisponible")))

        do {
            _ = try await E2EELiveLocationRelayClient(api: api).probe()
            XCTFail("un 503 ne dit pas que la passerelle ne relaie pas")
        } catch MeeshyError.rejected(let rejection) {
            XCTAssertEqual(rejection.statusCode, 503)
        }
    }
}
