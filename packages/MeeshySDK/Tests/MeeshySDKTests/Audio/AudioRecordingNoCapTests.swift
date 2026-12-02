import XCTest
@testable import MeeshySDK

/// Directive produit 2026-07-26, resserrée par #21184 : story, post, réel et
/// échantillon de voix n'ont **aucun plafond de durée**. Seul le vocal du fil
/// (`.voiceMessage`) en porte un, appliqué par l'enregistreur
/// (`CaptureLimitsTests`).
final class AudioRecordingNoCapTests: XCTestCase {

    /// Chaque preset hors du vocal du fil enregistre aussi longtemps que
    /// l'utilisateur le souhaite.
    func test_everyPreset_recordsWithoutADurationCap() {
        let presets: [AudioRecordingSettings] = [
            .standard, .story, .voiceSample, .opusVoiceMessage,
        ]
        for preset in presets {
            XCTAssertNil(preset.maxDuration)
            XCTAssertGreaterThanOrEqual(preset.minimumDuration, 0)
        }
    }

    /// Le plancher, lui, reste : il protège d'un tap accidentel, il ne limite
    /// pas l'expression de l'utilisateur.
    func test_minimumDurationIsPreserved_itGuardsAgainstAccidentalTaps() {
        XCTAssertEqual(AudioRecordingSettings.standard.minimumDuration, 0.5, accuracy: 0.001)
        XCTAssertEqual(AudioRecordingSettings.story.minimumDuration, 0.5, accuracy: 0.001)
        XCTAssertEqual(AudioRecordingSettings.voiceSample.minimumDuration, 10, accuracy: 0.001,
                       "L'échantillon de voix a besoin d'assez de matière pour le clonage.")
    }

    /// Les autres réglages d'encodage ne bougent pas : retirer le plafond ne
    /// doit pas changer la qualité ni le format des fichiers produits.
    func test_encodingSettingsAreUntouched() {
        XCTAssertEqual(AudioRecordingSettings.story.sampleRate, 44100, accuracy: 0.001)
        XCTAssertEqual(AudioRecordingSettings.story.bitRate, 64000)
        XCTAssertEqual(AudioRecordingSettings.story.numberOfChannels, 1)
        XCTAssertEqual(AudioRecordingSettings.opusVoiceMessage.codec, .opus)
        XCTAssertEqual(AudioRecordingSettings.opusVoiceMessage.sampleRate, 48000, accuracy: 0.001)
    }

    /// L'initialiseur reste utilisable sans mentionner de plafond, et n'en pose
    /// alors aucun.
    func test_settingsCanBeBuiltWithoutMentioningACap() {
        let custom = AudioRecordingSettings(minimumDuration: 1, sampleRate: 22050,
                                            numberOfChannels: 2, bitRate: 32000)
        XCTAssertEqual(custom.minimumDuration, 1, accuracy: 0.001)
        XCTAssertEqual(custom.sampleRate, 22050, accuracy: 0.001)
        XCTAssertEqual(custom.numberOfChannels, 2)
        XCTAssertEqual(custom.bitRate, 32000)
        XCTAssertEqual(custom.codec, .aac, "Le codec par défaut reste AAC.")
        XCTAssertNil(custom.maxDuration)
    }
}
