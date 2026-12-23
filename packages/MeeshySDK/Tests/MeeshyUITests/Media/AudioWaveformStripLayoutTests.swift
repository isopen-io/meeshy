import Foundation
import Testing
@testable import MeeshyUI

/// **L'onde se lit grande, le compteur se pose en son centre** (#18526, puis
/// #21526 : la bande de la puce a disparu, le pourcentage s'écrit sous l'anneau, #21749).
@Suite("AudioWaveformStripLayout")
struct AudioWaveformStripLayoutTests {

    @Test("le ruban est la zone de frottement : une cible de toucher entière, les barres dedans")
    func strip_isTheScrubZone() {
        #expect(AudioWaveformStripLayout.stripHeight >= 44)
        #expect(AudioWaveformStripLayout.barsHeight <= AudioWaveformStripLayout.stripHeight)
        #expect(AudioWaveformStripLayout.barMaxHeight <= AudioWaveformStripLayout.barsHeight)
    }

    @Test("une barre est lue quand son centre est atteint : aucune à 0, toutes à 1")
    func playedBars_crossAtTheBarCentre() {
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: 0) == 0)
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: 0.124) == 0)
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: 0.125) == 1)
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: 0.5) == 2)
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: 1) == 4)
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: 9) == 4)
        #expect(AudioWaveformStripLayout.playedBars(count: 4, progress: .nan) == 0)
        #expect(AudioWaveformStripLayout.playedBars(count: 0, progress: 0.5) == 0)
    }

    @Test("les hauteurs suivent les échantillons, ou la forme procédurale en attendant")
    func barHeights_followSamplesOrPlaceholder() {
        #expect(AudioWaveformStripLayout.barHeights(samples: [], count: 3)
            == (0..<3).map(AudioWaveformStripLayout.placeholderHeight(index:)))
        #expect(AudioWaveformStripLayout.barHeights(samples: [0, 1], count: 2)
            == [AudioWaveformStripLayout.barMinHeight, AudioWaveformStripLayout.barMaxHeight])
        #expect(AudioWaveformStripLayout.barHeights(samples: [1], count: 0).isEmpty)
    }

    @Test("le ruban est plus grand que l'ancien (24 pt) et les barres plus hautes (22 pt)")
    func strip_isAmplified() {
        #expect(AudioWaveformStripLayout.stripHeight > 24)
        #expect(AudioWaveformStripLayout.barMaxHeight > 22)
    }

    @Test("la courbe relève les passages calmes : 25 % d'amplitude donne la moitié de la hauteur")
    func barHeight_curveIsPronounced() {
        let quarter = AudioWaveformStripLayout.barHeight(normalized: 0.25)
        #expect(abs(quarter - AudioWaveformStripLayout.barMaxHeight * 0.5) < 0.01)
        #expect(AudioWaveformStripLayout.barHeight(normalized: 1) == AudioWaveformStripLayout.barMaxHeight)
        #expect(AudioWaveformStripLayout.barHeight(normalized: 0) == AudioWaveformStripLayout.barMinHeight)
    }

    @Test("une amplitude hors bornes ou NaN reste dans le ruban")
    func barHeight_isClamped() {
        #expect(AudioWaveformStripLayout.barHeight(normalized: 7) == AudioWaveformStripLayout.barMaxHeight)
        #expect(AudioWaveformStripLayout.barHeight(normalized: -1) == AudioWaveformStripLayout.barMinHeight)
        #expect(AudioWaveformStripLayout.barHeight(normalized: .nan) == AudioWaveformStripLayout.barMinHeight)
        for i in 0..<96 {
            let h = AudioWaveformStripLayout.placeholderHeight(index: i)
            #expect(h >= AudioWaveformStripLayout.barMinHeight && h <= AudioWaveformStripLayout.barMaxHeight)
        }
    }

    @Test("la vue compose la loi : la piste est une feuille, le compteur en son centre, plus de bande basse")
    func player_composesTheLayout() throws {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        func source(_ name: String) throws -> String {
            try String(contentsOf: root.appendingPathComponent("Sources/MeeshyUI/Media/\(name)"), encoding: .utf8)
        }
        let player = try source("AudioPlayerView.swift")
        let track = try source("AudioWaveformTrack.swift")
        #expect(track.contains("AudioWaveformStripLayout.stripHeight"))
        #expect(track.contains("AudioWaveformStripLayout.barsHeight"))
        #expect(player.contains("AudioWaveformTrack("))
        #expect(player.contains(".overlay(alignment: .center) { if showsProgressText, kindPresentation.ornaments.showsCenterCounter { waveformCounter } }"),
                "le compteur se pose au centre de l'onde, et de l'onde seule (#21694)")
        #expect(!player.contains(".overlay(alignment: .bottomLeading)"), "plus de puce sous les barres")
        #expect(!player.contains("frame(height: 24)"))
        #expect(!player.contains("pow(normalized, 0.65)"))
    }
}
