import XCTest
@testable import MeeshySDK

/// Ce qui dit « cette passerelle ne sert pas encore cette route », et ce qui ne le dit pas.
final class OlderGatewayRefusalTests: XCTestCase {

    func test_matches_aRouteTheGatewayDoesNotServe() {
        XCTAssertTrue(OlderGatewayRefusal.matches(MeeshyError.server(statusCode: 404, message: "")))
        XCTAssertTrue(OlderGatewayRefusal.matches(MeeshyError.server(statusCode: 400, message: "")))
        XCTAssertTrue(OlderGatewayRefusal.matches(MeeshyError.forbidden(reason: nil, body: nil)))
        XCTAssertTrue(OlderGatewayRefusal.matches(MeeshyError.rejected(APIRejection(statusCode: 404, code: nil, message: ""))))
    }

    func test_matches_anAnswerInTheShapeOfAnOlderRoute() {
        let error = DecodingError.valueNotFound(String.self, .init(codingPath: [], debugDescription: ""))
        XCTAssertTrue(OlderGatewayRefusal.matches(error))
        XCTAssertTrue(OlderGatewayRefusal.matches(MeeshyError.unknown(error)))
    }

    func test_matches_neverASessionALimitAnOutageOrTheNetwork() {
        XCTAssertFalse(OlderGatewayRefusal.matches(MeeshyError.auth(.sessionExpired)))
        XCTAssertFalse(OlderGatewayRefusal.matches(MeeshyError.server(statusCode: 401, message: "")))
        XCTAssertFalse(OlderGatewayRefusal.matches(MeeshyError.server(statusCode: 429, message: "")))
        XCTAssertFalse(OlderGatewayRefusal.matches(MeeshyError.rejected(APIRejection(statusCode: 429, code: "X", message: ""))))
        XCTAssertFalse(OlderGatewayRefusal.matches(MeeshyError.server(statusCode: 503, message: "")))
        XCTAssertFalse(OlderGatewayRefusal.matches(MeeshyError.network(.noConnection)))
        XCTAssertFalse(OlderGatewayRefusal.matches(URLError(.notConnectedToInternet)))
    }
}
