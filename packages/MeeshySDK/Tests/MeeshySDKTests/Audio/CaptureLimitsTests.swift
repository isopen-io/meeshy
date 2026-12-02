import Foundation
import Testing
@testable import MeeshySDK

@Suite("Plafonds d'enregistrement (#21184)")
struct CaptureLimitsTests {

    @Test("les plafonds recopient capture-limits.ts")
    func limitsMirrorTheSharedConstants() {
        #expect(CaptureLimits.voiceRecordingMax == 75)
        #expect(CaptureLimits.capturedVideoMax == 300)
        #expect(CaptureLimits.countdownWindow == 10)
    }

    @Test("avant les dix dernières secondes, la prise est libre")
    func beforeTheWindow_isFree() {
        #expect(CaptureCountdown.of(elapsed: 0, limit: 75) == .free)
        #expect(CaptureCountdown.of(elapsed: 64.9, limit: 75) == .free)
        #expect(CaptureCountdown.of(elapsed: 289.5, limit: 300) == .free)
    }

    @Test("à 1:05, le temps restant paraît ; à 1:07, encore 8 s")
    func insideTheWindow_countsDownInWholeSeconds() {
        #expect(CaptureCountdown.of(elapsed: 65, limit: 75) == .closing(remaining: 10))
        #expect(CaptureCountdown.of(elapsed: 67, limit: 75) == .closing(remaining: 8))
        #expect(CaptureCountdown.of(elapsed: 74.2, limit: 75) == .closing(remaining: 1))
        #expect(CaptureCountdown.of(elapsed: 292, limit: 300) == .closing(remaining: 8))
    }

    @Test("au plafond, la prise est close")
    func atTheLimit_isReached() {
        #expect(CaptureCountdown.of(elapsed: 75, limit: 75) == .reached)
        #expect(CaptureCountdown.of(elapsed: 80, limit: 75) == .reached)
        #expect(CaptureCountdown.of(elapsed: 75, limit: 75).remainingSeconds == 0)
    }

    @Test("sans plafond, aucun compte à rebours ni jauge")
    func withoutALimit_nothingCountsDown() {
        #expect(CaptureCountdown.of(elapsed: 7_200, limit: nil) == .free)
        #expect(CaptureCountdown.of(elapsed: 7_200, limit: nil).remainingSeconds == nil)
        #expect(CaptureCountdown.of(elapsed: .nan, limit: 75) == .free)
        #expect(CaptureCountdown.fraction(elapsed: 30, limit: nil) == 0)
    }

    @Test("la jauge suit la part du plafond, bornée")
    func fraction_isBounded() {
        #expect(CaptureCountdown.fraction(elapsed: 37.5, limit: 75) == 0.5)
        #expect(CaptureCountdown.fraction(elapsed: 90, limit: 75) == 1)
        #expect(CaptureCountdown.fraction(elapsed: -1, limit: 75) == 0)
    }

    @Test("seul le vocal du fil porte un plafond, et c'est celui de la constante")
    func onlyTheVoiceMessagePresetIsCapped() {
        #expect(AudioRecordingSettings.voiceMessage.maxDuration == CaptureLimits.voiceRecordingMax)
        #expect(AudioRecordingSettings.voiceMessage.minimumDuration == AudioRecordingSettings.standard.minimumDuration)
        #expect(AudioRecordingSettings.voiceMessage.codec == .aac)
        let uncapped: [AudioRecordingSettings] = [.standard, .story, .voiceSample, .opusVoiceMessage]
        #expect(uncapped.allSatisfy { $0.maxDuration == nil })
    }
}
