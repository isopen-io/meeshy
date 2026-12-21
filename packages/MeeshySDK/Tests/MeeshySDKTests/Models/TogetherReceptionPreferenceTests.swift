import XCTest
@testable import MeeshySDK

/// « Recevoir les invitations « ensemble » » (#17988) : l'interrupteur GLOBAL que la passerelle sert sous
/// `notification.togetherEnabled` (#17023). Absent = reçu, et jamais renvoyé tant qu'il n'a pas été appris : un cache
/// d'avant le champ ne rallume pas un refus posé depuis le web.
final class TogetherReceptionPreferenceTests: XCTestCase {

    private func decode(_ json: String) throws -> UserNotificationPreferences {
        try JSONDecoder().decode(UserNotificationPreferences.self, from: Data(json.utf8))
    }

    private func encodedObject(_ prefs: UserNotificationPreferences) throws -> [String: Any] {
        let data = try JSONEncoder().encode(prefs)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func test_receivesTogether_absentFromPayload_isTrue() throws {
        XCTAssertTrue(try decode("{}").receivesTogether)
        XCTAssertTrue(UserNotificationPreferences.defaults.receivesTogether)
    }

    func test_receivesTogether_servedFalse_isFalse() throws {
        XCTAssertFalse(try decode(#"{"togetherEnabled":false}"#).receivesTogether)
    }

    func test_encode_neverLearnedNorChosen_omitsTheField() throws {
        XCTAssertNil(try encodedObject(try decode(#"{"pushEnabled":true}"#))["togetherEnabled"])
        XCTAssertNil(try encodedObject(.defaults)["togetherEnabled"])
    }

    func test_turningOff_writesFalse_andLeavesTalkieUntouched() throws {
        var prefs = UserNotificationPreferences.defaults
        prefs.receivesTogether = false
        let object = try encodedObject(prefs)
        XCTAssertEqual(object["togetherEnabled"] as? Bool, false)
        XCTAssertNil(object["talkieEnabled"], "couper « ensemble » ne touche pas au talkie")
        XCTAssertFalse(try decode(String(decoding: JSONEncoder().encode(prefs), as: UTF8.self)).receivesTogether)
    }
}
