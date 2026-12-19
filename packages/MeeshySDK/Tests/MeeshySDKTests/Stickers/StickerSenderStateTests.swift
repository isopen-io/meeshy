import Foundation
import Testing
@testable import MeeshySDK

@Suite("Un Instant en direct suit l'expéditeur (#23813, #23815)")
struct StickerSenderStateTests {
    private static let paris = Locale(identifier: "fr_FR")
    private static let lyon = StickerLiveTarget(latitude: 45.764, longitude: 4.8357)!

    private func sender(battery: Int? = 45, charging: Bool? = false,
                        network: LiveDeviceNetwork? = .wifi) -> StickerSenderState {
        StickerSenderState(latitude: 45.7578, longitude: 4.832,
                           device: LiveDeviceState(battery: battery, charging: charging, network: network))
    }

    @Test("la distance jusqu'à la destination et la batterie s'écrivent depuis le partage ; le lieu écrit reste")
    func followedTexts() {
        let texts = sender().texts([.distance, .lieu, .texte], target: Self.lyon, locale: Self.paris)
        #expect(texts[.lieu] == nil)
        #expect(texts[.distance]?.hasSuffix("m") == true)
        #expect(texts[.texte] == nil)
        #expect(sender(charging: true).texts([.batterie, .appareil], target: nil)[.batterie] == "45 % ⚡")
        #expect(sender().texts([.batterie], target: nil)[.batterie] == "45 %")
    }

    @Test("ce que l'état ne sait pas écrire laisse la saisie en place")
    func unknownKeepsTyped() {
        let texts = sender(battery: nil).texts([.distance, .lieu, .batterie], target: nil)
        #expect(texts.isEmpty)
        #expect(sender().texts([.heure, .meteo, .date], target: Self.lyon).isEmpty)
    }

    @Test("la distance se recalcule quand l'expéditeur avance")
    func distanceFollows() {
        let far = StickerSenderState(latitude: 45.75, longitude: 4.85)
        let near = StickerSenderState(latitude: 45.7641, longitude: 4.8358)
        #expect(far.distance(to: Self.lyon) > near.distance(to: Self.lyon))
        #expect(near.distance(to: Self.lyon) < 50)
    }

    @Test("la distance s'écrit en mètres, puis en kilomètres, ou en milles là où l'on compte en milles")
    func distanceUnits() {
        let short = StickerSenderState.distanceText(meters: 847, locale: Self.paris)
        let mid = StickerSenderState.distanceText(meters: 3_240, locale: Self.paris)
        let long = StickerSenderState.distanceText(meters: 12_400, locale: Self.paris)
        #expect(short.contains("850"))
        #expect(mid.contains("3,2") && mid.contains("km"))
        #expect(long.contains("12") && !long.contains(","))
        #expect(StickerSenderState.distanceText(meters: 3_240, locale: Locale(identifier: "en_US")).contains("mi"))
        #expect(StickerSenderState.distanceText(meters: -5, locale: Self.paris).contains("0"))
    }

    @Test("la destination voyage à quatre décimales et se relit ; mal formée ou hors de la Terre, elle n'existe pas")
    func targetRoundTrip() {
        let slots = Self.lyon.slots
        #expect(slots == [StickerLiveTarget.slot: "45.7640,4.8357"])
        #expect(StickerLiveTarget.of(slots) == Self.lyon)
        #expect(StickerLiveTarget.of(["cible": " 45.7640 , 4.8357 "]) == Self.lyon)
        #expect(StickerLiveTarget(latitude: 91, longitude: 0) == nil)
        #expect(StickerLiveTarget(latitude: .nan, longitude: 0) == nil)
        #expect(StickerLiveTarget.of(["cible": "45.7"]) == nil)
        #expect(StickerLiveTarget.of(["cible": "a,b"]) == nil)
        #expect(StickerLiveTarget.of(["cible": "45,,4"]) == nil)
        #expect(StickerLiveTarget.of([:]) == nil)
    }
}
