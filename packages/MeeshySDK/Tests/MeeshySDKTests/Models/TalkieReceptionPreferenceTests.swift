import XCTest
@testable import MeeshySDK

/// « Recevoir le talkie » (#20707) : l'interrupteur GLOBAL que la passerelle sert
/// sous `notification.talkieEnabled` et qu'obéit `talkieGate` (#14407). Absent =
/// reçu, et jamais renvoyé tant qu'il n'a pas été appris : un cache d'avant le
/// champ ne rallume pas un refus posé depuis le web.
final class TalkieReceptionPreferenceTests: XCTestCase {

    private func decode(_ json: String) throws -> UserNotificationPreferences {
        try JSONDecoder().decode(UserNotificationPreferences.self, from: Data(json.utf8))
    }

    private func encodedObject(_ prefs: UserNotificationPreferences) throws -> [String: Any] {
        let data = try JSONEncoder().encode(prefs)
        return try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    }

    func test_receivesTalkie_absentFromPayload_isTrue() throws {
        XCTAssertTrue(try decode("{}").receivesTalkie)
        XCTAssertTrue(UserNotificationPreferences.defaults.receivesTalkie)
    }

    func test_receivesTalkie_servedFalse_isFalse() throws {
        XCTAssertFalse(try decode(#"{"talkieEnabled":false}"#).receivesTalkie)
    }

    func test_encode_neverLearnedNorChosen_omitsTheField() throws {
        let object = try encodedObject(try decode(#"{"pushEnabled":true}"#))
        XCTAssertNil(object["talkieEnabled"])
        XCTAssertNil(try encodedObject(.defaults)["talkieEnabled"])
    }

    func test_encode_servedValue_isSentBackUnchanged() throws {
        let object = try encodedObject(try decode(#"{"talkieEnabled":false}"#))
        XCTAssertEqual(object["talkieEnabled"] as? Bool, false)
    }

    func test_turningOff_writesFalse_andRoundTrips() throws {
        var prefs = UserNotificationPreferences.defaults
        prefs.receivesTalkie = false
        XCTAssertEqual(try encodedObject(prefs)["talkieEnabled"] as? Bool, false)
        let data = try JSONEncoder().encode(prefs)
        XCTAssertFalse(try JSONDecoder().decode(UserNotificationPreferences.self, from: data).receivesTalkie)
    }

    func test_turningBackOn_writesTrue() throws {
        var prefs = try decode(#"{"talkieEnabled":false}"#)
        prefs.receivesTalkie = true
        XCTAssertEqual(try encodedObject(prefs)["talkieEnabled"] as? Bool, true)
    }
}
