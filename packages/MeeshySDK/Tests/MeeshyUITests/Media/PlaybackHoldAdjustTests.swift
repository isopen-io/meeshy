import CoreGraphics
import Foundation
import Testing
@testable import MeeshyUI

/// Tenir puis glisser règle la lecture (#25948).
@Suite("PlaybackAdjustLaw — tenir puis glisser")
struct PlaybackHoldAdjustTests {

    @Test("le geste ne choisit son sens qu'au seuil, et la direction dominante l'emporte")
    func axis_isTheDominantDirection() {
        #expect(PlaybackAdjustLaw.axis(for: CGSize(width: 4, height: -5), offersVolume: true) == nil)
        #expect(PlaybackAdjustLaw.axis(for: CGSize(width: -20, height: 6), offersVolume: true) == .speed)
        #expect(PlaybackAdjustLaw.axis(for: CGSize(width: 6, height: -20), offersVolume: true) == .volume)
    }

    @Test("sans volume à régler, un glissement vertical ne fait rien")
    func axis_withoutVolume_isSpeedOnly() {
        #expect(PlaybackAdjustLaw.axis(for: CGSize(width: 2, height: 60), offersVolume: false) == nil)
        #expect(PlaybackAdjustLaw.axis(for: CGSize(width: 10, height: 60), offersVolume: false) == .speed)
    }

    @Test("à droite plus vite, à gauche plus lentement, revenir au départ rend la vitesse du départ")
    func speed_followsTheDirection() {
        let step = PlaybackAdjustLaw.axisThreshold + PlaybackAdjustLaw.pointsPerSpeedStep
        #expect(PlaybackAdjustLaw.speed(from: .x1_0, travel: step).rawValue == 1.1)
        #expect(PlaybackAdjustLaw.speed(from: .x1_0, travel: -step).rawValue == 0.9)
        #expect(PlaybackAdjustLaw.speed(from: .x1_25, travel: 0) == .x1_25)
    }

    @Test("la vitesse et le volume restent dans leurs bornes")
    func values_areBounded() {
        #expect(PlaybackAdjustLaw.speed(from: .x1_0, travel: 5000).rawValue == 2.0)
        #expect(PlaybackAdjustLaw.speed(from: .x1_0, travel: -5000).rawValue == 0.5)
        #expect(PlaybackAdjustLaw.volume(from: 0.5, travel: -5000) == 1)
        #expect(PlaybackAdjustLaw.volume(from: 0.5, travel: 5000) == 0)
        #expect(PlaybackAdjustLaw.speed(from: .x1_5, travel: .nan) == .x1_5)
    }

    @Test("monter le doigt monte le son, le descendre le baisse")
    func volume_followsTheFinger() {
        let step = PlaybackAdjustLaw.axisThreshold + PlaybackAdjustLaw.pointsPerVolumeStep
        #expect(PlaybackAdjustLaw.volume(from: 0.5, travel: -step) == 0.55)
        #expect(PlaybackAdjustLaw.volume(from: 0.5, travel: step) == 0.45)
    }

    @Test("le bouton prend la pression avant la pièce (0,3 s) et la rangée (0,35 s)")
    func hold_isShorterThanTheGesturesBehind() {
        #expect(PlaybackAdjustLaw.holdDuration < 0.3)
    }

    @Test("une vitesse libre se lit et rejoint le palier au-dessus")
    func speed_labelAndNext() {
        #expect(PlaybackSpeed.x1_0.label == "1\u{00D7}")
        #expect(PlaybackSpeed.x1_25.label == "1.25\u{00D7}")
        #expect(PlaybackSpeed(rawValue: 1.3).label == "1.3\u{00D7}")
        #expect(PlaybackSpeed(rawValue: 1.3).next() == .x1_5)
        #expect(PlaybackSpeed.x1_0.next() == .x1_25)
        #expect(PlaybackSpeed.x2_25.next() == .x0_8)
    }

    @Test("le volume du moteur est borné")
    @MainActor
    func manager_setVolume_isClamped() {
        let player = AudioPlaybackManager()
        #expect(player.volume == 1)
        player.setVolume(0.3)
        #expect(player.volume == 0.3)
        player.setVolume(4)
        #expect(player.volume == 1)
        player.setVolume(-1)
        #expect(player.volume == 0)
    }

    @Test("l'onde distingue la tête, le lu, le déjà écouté et le jamais écouté")
    func barTone_hasFourStates() {
        let tones = (0..<5).map { AudioWaveformStripLayout.tone(index: $0, playedBars: 2, heardBars: 4) }
        #expect(tones == [.played, .head, .heard, .heard, .unheard])
        #expect(AudioWaveformStripLayout.tone(index: 0, playedBars: 0, heardBars: 0) == .unheard)
    }

    @Test("au repos, le compteur dit la durée entière, même d'un vocal écouté jusqu'au bout")
    func counter_atRest_isTheWholeDuration() {
        let resting = AudioPlayerView.progressDisplay(liveProgress: 0, liveCurrentTime: 0, restingProgress: 1,
                                                      resumePosition: nil, totalDuration: 65)
        #expect(resting.counterElapsed == 0)
        #expect(AudioWaveformChipLaw.countdownLabel(total: 65, elapsed: resting.counterElapsed,
                                                    locale: Locale(identifier: "en_US")) == "1:05")
        let live = AudioPlayerView.progressDisplay(liveProgress: 0.5, liveCurrentTime: 30, restingProgress: 1,
                                                   resumePosition: nil, totalDuration: 60)
        #expect(live.counterElapsed == 30)
    }
}
