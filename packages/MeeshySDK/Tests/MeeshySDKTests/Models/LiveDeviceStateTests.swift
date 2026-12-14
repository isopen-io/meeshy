import Testing
import Foundation
@testable import MeeshySDK

/// #23812 — l'état du téléphone voyage, en option, avec le partage de position en direct.
/// Les charges partent de la forme RÉELLE que la passerelle émet, et traversent le décodeur socket.
@Suite("L'état du téléphone voyage avec le partage en direct (#23812)")
struct LiveDeviceStateTests {

    private static func decode<T: Decodable>(_ type: T.Type, _ json: String) throws -> T {
        try MeeshyCoders.decoder(.socket).decode(type, from: Data(json.utf8))
    }

    @Test("le démarrage servi porte l'état de l'expéditeur")
    func startedEventCarriesTheDeviceState() throws {
        let event = try Self.decode(LiveLocationStartedEvent.self, #"""
            {"conversationId":"c1","userId":"u1","username":"alice","latitude":48.85,"longitude":2.35,
             "durationMinutes":60,"expiresAt":"2026-12-14T10:00:00.000Z","startedAt":"2026-12-14T09:00:00.000Z",
             "device":{"battery":85,"charging":true,"network":"wifi","reportedAtMs":1797238800000}}
            """#)
        #expect(event.device == LiveDeviceState(
            battery: 85, charging: true, network: .wifi,
            reportedAt: Date(timeIntervalSince1970: 1_797_238_800)
        ))
    }

    @Test("une charge d'avant #23812, sans état, se décode comme avant")
    func eventWithoutDeviceStillDecodes() throws {
        let event = try Self.decode(LiveLocationUpdatedEvent.self, #"""
            {"conversationId":"c1","userId":"u1","latitude":48.85,"longitude":2.35,"timestamp":"2026-12-14T09:05:00.000Z"}
            """#)
        #expect(event.device == nil)
        #expect(event.latitude == 48.85)
    }

    @Test("une valeur inconnue retire ce champ seul, jamais l'événement")
    func unknownValuesDropTheFieldNotTheEvent() throws {
        let event = try Self.decode(LiveLocationUpdatedEvent.self, #"""
            {"conversationId":"c1","userId":"u1","latitude":1,"longitude":2,
             "device":{"battery":"plein","charging":true,"network":"satellite"}}
            """#)
        #expect(event.device == LiveDeviceState(charging: true))
    }

    @Test("une batterie hors bornes est retirée à la lecture")
    func outOfRangeBatteryIsDropped() throws {
        let state = try Self.decode(LiveDeviceState.self, #"{"battery":140,"network":"cellular"}"#)
        #expect(state == LiveDeviceState(network: .cellular))
    }

    @Test("la batterie est ramenée au palier de 5 %, comme le fait le serveur")
    func batteryIsSteppedLikeTheServer() {
        #expect(LiveDeviceState(battery: 87).battery == 85)
        #expect(LiveDeviceState(battery: 88).battery == 90)
        #expect(LiveDeviceState(battery: 62).battery == 60)
        #expect(LiveDeviceState(battery: 104).battery == 100)
        #expect(LiveDeviceState(battery: -3).battery == 0)
    }

    @Test("la fraction système devient un palier ; un niveau inconnu (-1) n'envoie rien")
    func systemFractionBecomesAStep() {
        #expect(LiveDeviceState(batteryFraction: 0.33, charging: false, network: nil).battery == 35)
        #expect(LiveDeviceState(batteryFraction: -1, charging: nil, network: nil).isEmpty)
        #expect(LiveDeviceState(batteryFraction: nil, charging: nil, network: nil).isEmpty)
    }

    @Test("sans état, la charge envoyée garde sa forme d'avant : aucune clé device")
    func payloadWithoutDeviceOmitsTheKey() throws {
        let payload = LiveLocationUpdatePayload(conversationId: "c1", latitude: 1, longitude: 2)
        let json = try #require(String(data: JSONEncoder().encode(payload), encoding: .utf8))
        #expect(!json.contains("device"))
    }

    @Test("avec un état, la charge envoyée le porte, sans clé vide")
    func payloadWithDeviceCarriesIt() throws {
        let payload = LiveLocationStartPayload(conversationId: "c1", latitude: 1, longitude: 2, durationMinutes: 15,
                                               device: LiveDeviceState(battery: 40, network: .offline))
        let object = try #require(
            JSONSerialization.jsonObject(with: JSONEncoder().encode(payload)) as? [String: Any]
        )
        let device = try #require(object["device"] as? [String: Any])
        #expect(device["battery"] as? Int == 40)
        #expect(device["network"] as? String == "offline")
        #expect(device["charging"] == nil)
    }

    @Test("la date de réception est celle du serveur : le client ne la renvoie jamais")
    func reportedAtIsNeverSent() throws {
        let state = LiveDeviceState(battery: 50, reportedAt: Date(timeIntervalSince1970: 1_797_238_800))
        let json = try #require(String(data: JSONEncoder().encode(state), encoding: .utf8))
        #expect(!json.contains("reportedAt"))
        #expect(json.contains("\"battery\":50"))
    }

    @Test("une date de réception mal formée retire la date seule")
    func malformedReportedAtDropsTheDateOnly() throws {
        let state = try Self.decode(LiveDeviceState.self, #"{"battery":20,"reportedAtMs":"hier"}"#)
        #expect(state == LiveDeviceState(battery: 20))
    }

    @Test("le réseau mesuré se publie au grain du contrat : la qualité du cellulaire ne part pas")
    func networkConditionMapsToTheContract() {
        #expect(LiveDeviceNetwork(.wifi) == .wifi)
        #expect(LiveDeviceNetwork(.goodCellular) == .cellular)
        #expect(LiveDeviceNetwork(.badCellular) == .cellular)
        #expect(LiveDeviceNetwork(.offline) == .offline)
    }

    @Test("un relevé de batterie devient un palier ; sans relevé, seul le réseau part")
    func batteryReadingBecomesAState() {
        let state = LiveDeviceState(reading: BatteryReading(level: 63, charging: true, lowPower: true), network: .badCellular)
        #expect(state == LiveDeviceState(battery: 65, charging: true, network: .cellular))
        #expect(LiveDeviceState(reading: nil, network: .wifi) == LiveDeviceState(network: .wifi))
        #expect(LiveDeviceState(reading: nil, network: nil).isEmpty)
    }

    @Test("un partage en direct publie ses coordonnées au grain de la précision choisie")
    func precisionCoarsensLiveCoordinates() {
        let exact = LocationPrecision.exact.coarsened(latitude: 45.764_123, longitude: 4.835_659)
        #expect(exact.latitude == 45.764_123)
        #expect(exact.longitude == 4.835_659)
        let around = LocationPrecision.around.coarsened(latitude: 45.764_123, longitude: 4.835_659)
        #expect(around.latitude == 45.764)
        #expect(around.longitude == 4.836)
        let city = LocationPrecision.city.coarsened(latitude: -33.8678, longitude: 151.2073)
        #expect(city.latitude == -33.9)
        #expect(city.longitude == 151.2)
    }

    @Test("un partage en cours se resserre et ne se relâche jamais")
    func coarserKeepsTheCoarsestPrecision() {
        #expect(LocationPrecision.city.coarser(.exact) == .city)
        #expect(LocationPrecision.exact.coarser(.around) == .around)
        #expect(LocationPrecision.neighborhood.coarser(.city) == .city)
        #expect(LocationPrecision.around.coarser(.neighborhood) == .neighborhood)
        #expect(LocationPrecision.exact.coarser(.exact) == .exact)
    }

    @Test("un appareil immobile contre une frontière d'arrondi garde sa cellule publiée")
    func heldCellIgnoresNoiseAcrossTheBoundary() {
        let held = (latitude: 48.850, longitude: 2.350)
        let noisy = LocationPrecision.around.coarsened(latitude: 48.850_6, longitude: 2.350_6, holding: held)
        #expect(noisy.latitude == 48.850)
        #expect(noisy.longitude == 2.350)
    }

    @Test("un vrai déplacement change la cellule publiée")
    func heldCellMovesWhenThePointReallyLeaves() {
        let held = (latitude: 48.850, longitude: 2.350)
        let moved = LocationPrecision.around.coarsened(latitude: 48.851_2, longitude: 2.348_7, holding: held)
        #expect(moved.latitude == 48.851)
        #expect(moved.longitude == 2.349)
    }

    @Test("une cellule plus fine publiée avant un resserrement ne survit pas")
    func heldCellIsSnappedToTheCurrentGrain() {
        let held = (latitude: 45.764, longitude: 4.836)
        let point = LocationPrecision.city.coarsened(latitude: 45.764_2, longitude: 4.836_1, holding: held)
        #expect(point.latitude == 45.8)
        #expect(point.longitude == 4.8)
    }

    @Test("l'accusé de démarrage dit si le partage est ouvert, refusé ou incertain")
    func startVerdictReadsTheAck() {
        #expect(LiveLocationStartVerdict.read(.accepted(SocketAckNoPayload())) == .started)
        let refusal = SocketAckRefusal(response: ["success": false, "error": "refusé", "code": "E2EE_PLAINTEXT_REFUSED"])
        #expect(LiveLocationStartVerdict.read(.refused(refusal)) == .refused(code: "E2EE_PLAINTEXT_REFUSED"))
        #expect(LiveLocationStartVerdict.read(.timedOut) == .unconfirmed)
    }
}
