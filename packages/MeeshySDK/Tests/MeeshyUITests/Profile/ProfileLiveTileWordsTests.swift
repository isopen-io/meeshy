import Testing
import Foundation
@testable import MeeshyUI

/// Les tuiles du bloc « En direct » (#24049) : sous l'en-tête « Dernières infos · il y a 3 h », une tuile périmée ne
/// redit ni l'âge du relevé ni « Peut avoir changé » ; VoiceOver garde la phrase entière.
@Suite("Les tuiles « En direct » ne répètent pas ce que leur en-tête date")
@MainActor
struct ProfileLiveTileWordsTests {

    @Test("en direct, le lieu s'écrit tel quel et se dit comme il s'écrit")
    func place_live_isWrittenAsServed() {
        let words = ProfileLiveTileWords.place(name: "Alfama", liveDetail: "Quartier · encore 42 min", staleAgo: nil)

        #expect(words.title == ProfileVitrineCopy.position)
        #expect(words.detail == "Quartier · encore 42 min")
        #expect(words.spoken == nil)
    }

    @Test("périmé, le lieu garde son titre court et n'écrit plus l'âge ; VoiceOver dit « Dernière position connue »")
    func place_stale_writesNeitherLastKnownNorTheAge() throws {
        let words = ProfileLiveTileWords.place(name: "Alfama", liveDetail: "Quartier · encore 42 min", staleAgo: "il y a 3 h")

        #expect(words.title == ProfileVitrineCopy.position)
        #expect(words.detail == nil)
        let spoken = try #require(words.spoken)
        #expect(spoken.contains(ProfileVitrineCopy.lastPosition))
        #expect(spoken.contains("Alfama"))
        #expect(spoken.contains(ProfileVitrineCopy.measured("il y a 3 h")))
    }

    @Test("en direct, la batterie dit « En charge » ou rien")
    func device_live_keepsItsDetail() {
        let charging = ProfileLiveTileWords.device(title: "Batterie", value: "64 %", liveDetail: "En charge",
                                                   isStale: false, writesStaleNote: false)
        let idle = ProfileLiveTileWords.device(title: "Batterie", value: "64 %", liveDetail: nil, isStale: false,
                                               writesStaleNote: true)

        #expect(charging.detail == "En charge")
        #expect(charging.spoken == nil)
        #expect(idle.detail == nil)
        #expect(idle.spoken == nil)
    }

    @Test("périmée sous un en-tête daté, la tuile n'écrit pas « Peut avoir changé » et le dit")
    func device_stale_underADatedHeader_speaksTheNoteWithoutWritingIt() throws {
        let words = ProfileLiveTileWords.device(title: "Batterie", value: "64 %", liveDetail: "En charge", isStale: true,
                                                writesStaleNote: false)

        #expect(words.detail == nil)
        let spoken = try #require(words.spoken)
        #expect(spoken == ["Batterie", "64 %", ProfileVitrineCopy.mayHaveChanged].joined(separator: ", "))
    }

    @Test("périmée sans en-tête qui date le relevé, la tuile écrit « Peut avoir changé »")
    func device_stale_withoutAHeader_writesTheNote() {
        let words = ProfileLiveTileWords.device(title: "Batterie", value: "64 %", liveDetail: nil, isStale: true,
                                                writesStaleNote: true)

        #expect(words.detail == ProfileVitrineCopy.mayHaveChanged)
        #expect(words.spoken == nil)
    }
}
