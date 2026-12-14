import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

@Suite("La pile en direct montre le téléphone de l'expéditeur (#23815)")
@MainActor
struct StickerVivantFollowTests {

    @Test("VoiceOver dit le réseau de l'expéditeur après ce que la pile écrit, et rien d'un réseau inconnu")
    func speechSaysTheNetwork() {
        let values = StickerVivantValues(slots: ["batterie": "45 %", "appareil": "iPhone"])
        let label = StickerVivantSpeech.label(.pile, values: values, live: true, network: .cellular)
        let cellular = StickerVivantSpeech.networkName(.cellular)
        #expect(label.contains("45 %"))
        #expect(label.contains(cellular))
        #expect(label.range(of: "45 %")!.lowerBound < label.range(of: cellular)!.lowerBound)
        #expect(!StickerVivantSpeech.label(.pile, values: values, live: true).contains(cellular))
    }

    @Test("chaque réseau a son nom et son glyphe, tous distincts")
    func eachNetworkIsDistinct() {
        let names = Set(LiveDeviceNetwork.allCases.map(StickerVivantSpeech.networkName))
        let symbols = Set(LiveDeviceNetwork.allCases.map(StickerVivantBatteryArt.symbol))
        #expect(names.count == LiveDeviceNetwork.allCases.count)
        #expect(symbols.count == LiveDeviceNetwork.allCases.count)
    }

    @Test("ce que le partage écrit remplace la saisie, et le reste demeure")
    func followedReplaceTyped() {
        let typed = StickerVivantValues(slots: ["distance": "12 km", "lieu": "Lyon", "texte": "On arrive"])
        let state = StickerSenderState(latitude: 45.7578, longitude: 4.832, place: "Bellecour, Lyon")
        let shown = typed.replacing(state.texts(StickerVivant.route.data, target: nil))
        #expect(shown(.lieu) == "Bellecour, Lyon")
        #expect(shown(.distance) == "12 km")
        #expect(shown(.texte) == "On arrive")
    }
}
