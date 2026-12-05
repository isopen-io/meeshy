import Foundation
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

/// **Un audio dit ce qu'il est avant qu'on l'écoute** (#21179, planche « Origine et audios » § 4) : la nature
/// DÉCLARÉE décide du rendu, et sans nature le vocal d'aujourd'hui reste intact.
@Suite("AudioKindPresentation")
struct AudioKindPresentationTests {

    @Test("un vocal, et un audio sans nature, gardent la forme d'onde nue")
    func voiceAndAbsent_keepTheBareWaveform() {
        for kind in [AudioKind.voice, nil] {
            let plan = AudioKindPresentation.of(kind, originalName: "Réunion.m4a")
            #expect(plan.heading == nil)
            #expect(plan.track == .waveform)
            #expect(!plan.forcesSpeed)
        }
    }

    @Test("un fichier audio montre son nom, une capsule d'avancement et sa vitesse")
    func file_showsItsNameACapsuleAndItsSpeed() {
        let plan = AudioKindPresentation.of(.file, originalName: "Réunion budget 2027.m4a")
        #expect(plan.heading == .file(name: "Réunion budget 2027.m4a"))
        #expect(plan.heading?.fileName == "Réunion budget 2027.m4a")
        #expect(plan.track == .progressCapsule)
        #expect(plan.forcesSpeed)
    }

    @Test("un talkie se lit en spectre, une messagerie en onde, sous leur titre, sans jamais le nom du fichier")
    func talkieAndVoicemail_neverShowTheFileName() {
        let talkie = AudioKindPresentation.of(.talkie, originalName: "talkie_2026-11-30_1012.m4a")
        let voicemail = AudioKindPresentation.of(.voicemail, originalName: "voice.m4a")
        #expect(talkie.heading == .talkie)
        #expect(voicemail.heading == .voicemail)
        #expect(talkie.track == .spectrum)
        #expect(voicemail.track == .waveform)
        #expect(talkie.heading?.fileName == nil && voicemail.heading?.fileName == nil)
    }

    @Test("chaque titre a son libellé et son glyphe, jamais une clé brute")
    @MainActor
    func everyHeading_hasALabelAndASymbol() {
        for heading in [AudioKindPresentation.Heading.talkie, .voicemail, .file(name: "")] {
            #expect(!heading.title.isEmpty)
            #expect(!heading.title.hasPrefix("media."))
        }
        #expect(AudioKindPresentation.Heading.talkie.symbol?.isEmpty == false)
        #expect(AudioKindPresentation.Heading.voicemail.symbol?.isEmpty == false)
        #expect(AudioKindPresentation.Heading.file(name: "").fileName == nil)
    }

    @Test("au-delà d'une heure, la durée se dit en heures")
    func durationBeyondAnHour_readsInHours() {
        let en = Locale(identifier: "en_US")
        #expect(AudioWaveformChipLaw.durationLabel(total: 6728, locale: en) == "1:52:08")
        #expect(AudioWaveformChipLaw.durationLabel(total: 42, locale: en) == "0:42")
        #expect(AudioWaveformChipLaw.countdownLabel(total: 7200, elapsed: 0, locale: en) == "2:00:00")
    }
}
