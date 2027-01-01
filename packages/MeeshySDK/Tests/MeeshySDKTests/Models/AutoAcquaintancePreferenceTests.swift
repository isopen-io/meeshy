import Foundation
import Testing
@testable import MeeshySDK

/// « Connaissance automatique » (#14528, #14406) — `privacy.autoAcquaintance` n'a
/// pas de défaut stocké : `nil` = jamais réglé, et la valeur d'affichage suit
/// l'âge (`autoAcquaintanceEnabled` côté partagé). Le modèle doit donc porter
/// la clé en optionnel, la décoder sans l'inventer quand le serveur ne la
/// sert pas encore, et ne jamais l'émettre sur le fil tant qu'elle est `nil` :
/// un ancien serveur, en `.strict()`, refuserait la catégorie entière.
struct AutoAcquaintancePreferenceTests {

    private static func encodedKeys(of preferences: PrivacyPreferences) throws -> [String: Any] {
        try JSONSerialization.jsonObject(with: JSONEncoder().encode(preferences)) as? [String: Any] ?? [:]
    }

    @Test func defaults_neverSet() {
        #expect(PrivacyPreferences.defaults.autoAcquaintance == nil)
    }

    @Test func decodeWithoutTheKey_keepsNil_andDecodesTheRest() throws {
        let json = Data(#"{"showOnlineStatus":false,"showLastSeen":true}"#.utf8)
        let decoded = try JSONDecoder().decode(PrivacyPreferences.self, from: json)
        #expect(decoded.autoAcquaintance == nil)
        #expect(decoded.showOnlineStatus == false)
        #expect(decoded.showLastSeen == true)
    }

    @Test func decodeWithTheKey_keepsTheStoredChoice() throws {
        let refused = try JSONDecoder().decode(PrivacyPreferences.self, from: Data(#"{"autoAcquaintance":false}"#.utf8))
        let accepted = try JSONDecoder().decode(PrivacyPreferences.self, from: Data(#"{"autoAcquaintance":true}"#.utf8))
        #expect(refused.autoAcquaintance == false)
        #expect(accepted.autoAcquaintance == true)
    }

    @Test func encodeNil_neverPutsTheKeyOnTheWire() throws {
        let keys = try Self.encodedKeys(of: .defaults)
        #expect(keys["autoAcquaintance"] == nil)
    }

    @Test func encodeSetChoice_putsOnlyThatChoiceOnTheWire() throws {
        let refused = try Self.encodedKeys(of: PrivacyPreferences(autoAcquaintance: false))
        #expect(refused["autoAcquaintance"] as? Bool == false)
        let accepted = try Self.encodedKeys(of: PrivacyPreferences(autoAcquaintance: true))
        #expect(accepted["autoAcquaintance"] as? Bool == true)
    }

    @Test func roundTrip_preservesTheStoredChoice_andTheRest() throws {
        var preferences = PrivacyPreferences.defaults
        preferences.autoAcquaintance = false
        preferences.showOnlineStatus = false
        let decoded = try JSONDecoder().decode(PrivacyPreferences.self, from: JSONEncoder().encode(preferences))
        #expect(decoded.autoAcquaintance == false)
        #expect(decoded.showOnlineStatus == false)
    }
}
