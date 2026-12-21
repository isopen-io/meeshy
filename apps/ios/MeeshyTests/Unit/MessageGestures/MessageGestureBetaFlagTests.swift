import XCTest
@testable import Meeshy

/// #25116 (D5) — la bêta des gestes des messages : allumée par défaut en Debug,
/// éteinte en Release, l'interrupteur des Réglages primant sur le défaut, et la
/// surcharge process primant sur tout.
final class MessageGestureBetaFlagTests: XCTestCase {

    private func makeDefaults() -> UserDefaults {
        let suite = "MessageGestureBetaFlagTests.\(UUID().uuidString)"
        let defaults = UserDefaults(suiteName: suite)!
        defaults.removePersistentDomain(forName: suite)
        return defaults
    }

    // MARK: - Le défaut du build

    func test_isEnabled_untouchedInDebug_isOn() {
        XCTAssertTrue(MessageGestureBetaFlag.isEnabled(defaults: makeDefaults(), environment: [:], isDebugBuild: true))
    }

    func test_isEnabled_untouchedInRelease_isOff() {
        XCTAssertFalse(MessageGestureBetaFlag.isEnabled(defaults: makeDefaults(), environment: [:], isDebugBuild: false))
    }

    // MARK: - L'interrupteur prime sur le défaut, dans les deux sens

    func test_isEnabled_switchedOnInRelease_isOn() {
        let defaults = makeDefaults()
        MessageGestureBetaFlag.setEnabled(true, defaults: defaults)
        XCTAssertTrue(MessageGestureBetaFlag.isEnabled(defaults: defaults, environment: [:], isDebugBuild: false))
    }

    func test_isEnabled_switchedOffInDebug_isOff() {
        let defaults = makeDefaults()
        MessageGestureBetaFlag.setEnabled(false, defaults: defaults)
        XCTAssertFalse(MessageGestureBetaFlag.isEnabled(defaults: defaults, environment: [:], isDebugBuild: true))
    }

    func test_isEnabled_launchArgumentString_isReadAsABoolean() {
        let defaults = makeDefaults()
        defaults.set("NO", forKey: MessageGestureBetaFlag.userDefaultsKey)
        XCTAssertFalse(MessageGestureBetaFlag.isEnabled(defaults: defaults, environment: [:], isDebugBuild: true))
    }

    // MARK: - La surcharge process prime sur tout

    func test_isEnabled_environmentOne_forcesOnOverASwitchedOffRelease() {
        let defaults = makeDefaults()
        MessageGestureBetaFlag.setEnabled(false, defaults: defaults)
        let environment = [MessageGestureBetaFlag.environmentKey: "1"]
        XCTAssertTrue(MessageGestureBetaFlag.isEnabled(defaults: defaults, environment: environment, isDebugBuild: false))
    }

    func test_isEnabled_environmentZero_forcesOffOverASwitchedOnDebug() {
        let defaults = makeDefaults()
        MessageGestureBetaFlag.setEnabled(true, defaults: defaults)
        let environment = [MessageGestureBetaFlag.environmentKey: "0"]
        XCTAssertFalse(MessageGestureBetaFlag.isEnabled(defaults: defaults, environment: environment, isDebugBuild: true))
    }

    func test_isEnabled_environmentOtherValue_fallsBackToTheKeyThenTheBuild() {
        let environment = [MessageGestureBetaFlag.environmentKey: "yes"]
        XCTAssertFalse(MessageGestureBetaFlag.isEnabled(defaults: makeDefaults(), environment: environment, isDebugBuild: false))
    }

    // MARK: - Les clés sont celles de la planche

    func test_keys_areThoseOfThePlanche() {
        XCTAssertEqual(MessageGestureBetaFlag.userDefaultsKey, "meeshy.flag.message_gestures")
        XCTAssertEqual(MessageGestureBetaFlag.environmentKey, "MEESHY_FLAG_MESSAGE_GESTURES")
    }

    func test_setEnabled_writesTheKey_inBothDirections() {
        let defaults = makeDefaults()
        MessageGestureBetaFlag.setEnabled(true, defaults: defaults)
        XCTAssertEqual(defaults.object(forKey: MessageGestureBetaFlag.userDefaultsKey) as? Bool, true)
        MessageGestureBetaFlag.setEnabled(false, defaults: defaults)
        XCTAssertEqual(defaults.object(forKey: MessageGestureBetaFlag.userDefaultsKey) as? Bool, false)
    }
}
