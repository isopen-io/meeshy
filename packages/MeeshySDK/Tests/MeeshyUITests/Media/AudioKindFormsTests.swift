import Foundation
import SwiftUI
import Testing
@testable import MeeshySDK
@testable import MeeshyUI

/// **Un talkie, un vocal et un fichier son se lisent sous trois FORMES distinctes** (#21694, spécification porteur
/// du 2026-12-05) : l'onde, le spectre, la capsule — et chaque forme décide de ses ornements, sans doublon
/// d'avancement.
@Suite("Les trois formes d'un audio")
struct AudioKindFormsTests {

    private let en = Locale(identifier: "en_US")

    // MARK: - La loi de forme

    @Test("chaque nature a sa forme : onde, spectre, capsule")
    func track_forEachKind_isItsOwnForm() {
        #expect(AudioKindPresentation.track(for: .voice) == .waveform)
        #expect(AudioKindPresentation.track(for: .voicemail) == .waveform)
        #expect(AudioKindPresentation.track(for: nil) == .waveform)
        #expect(AudioKindPresentation.track(for: .talkie) == .spectrum)
        #expect(AudioKindPresentation.track(for: .file) == .progressCapsule)
        for kind in [AudioKind.voice, .voicemail, .talkie, .file, nil] {
            #expect(AudioKindPresentation.of(kind, originalName: "a.m4a").track == AudioKindPresentation.track(for: kind))
        }
    }

    @Test("l'onde porte l'anneau, le pourcentage et le compteur au centre, sans horloge à côté")
    func ornaments_waveform_ringAndCenterCounter() {
        let ornaments = AudioKindPresentation.Ornaments.of(.waveform)
        #expect(ornaments.showsPlaybackRing)
        #expect(ornaments.showsCenterCounter)
        #expect(!ornaments.showsRemainingClock)
        #expect(!ornaments.titleOpensFullscreen)
    }

    @Test("le spectre garde l'anneau, seul avancement, et l'horloge à côté ; rien sur ses barres")
    func ornaments_spectrum_ringAndClockNoCounter() {
        let ornaments = AudioKindPresentation.Ornaments.of(.spectrum)
        #expect(ornaments.showsPlaybackRing)
        #expect(!ornaments.showsCenterCounter)
        #expect(ornaments.showsRemainingClock)
        #expect(!ornaments.titleOpensFullscreen)
    }

    @Test("la capsule garde son horloge et retrouve l'anneau et le pourcentage ; son titre reste une porte (#21831)")
    func ornaments_capsule_ringClockAndTitle() {
        let ornaments = AudioKindPresentation.Ornaments.of(.progressCapsule)
        #expect(ornaments.showsPlaybackRing, "une seule façon de jouer un audio : l'anneau du kit autour de lecture/pause")
        #expect(!ornaments.showsCenterCounter)
        #expect(ornaments.showsRemainingClock, "le décompte « −m:ss » reste obligatoire sur un fichier son")
        #expect(ornaments.titleOpensFullscreen, "le titre ouvre tant que le pourcentage se tait")
    }

    @Test("toutes les formes portent l'anneau de lecture du kit (#21831)")
    func ornaments_everyForm_carriesThePlaybackRing() {
        for track in [AudioKindPresentation.Track.waveform, .spectrum, .progressCapsule] {
            #expect(AudioKindPresentation.Ornaments.of(track).showsPlaybackRing)
        }
    }

    @Test("aucune forme ne dit l'avancement deux fois : compteur central et horloge s'excluent")
    func ornaments_neverDoubleTheProgress() {
        for track in [AudioKindPresentation.Track.waveform, .spectrum, .progressCapsule] {
            let ornaments = AudioKindPresentation.Ornaments.of(track)
            #expect(!(ornaments.showsCenterCounter && ornaments.showsRemainingClock))
            #expect(ornaments.showsPlaybackRing || ornaments.titleOpensFullscreen, "une porte vers le plein écran reste")
        }
    }

    @Test("la loi de l'anneau : sans anneau de lecture demandé, le transfert garde quand même son anneau et son pourcentage")
    func ring_withoutPlaybackRing_transferKeepsRingAndPercent() {
        #expect(!AudioProgressRingRecipe.showsRing(voice: .playback, showsPlaybackRing: false))
        #expect(!AudioProgressRingRecipe.showsPercent(voice: .playback, showsPlaybackRing: false))
        #expect(AudioProgressRingRecipe.showsPercent(voice: .transfer, showsPlaybackRing: false))
        #expect(AudioProgressRingRecipe.showsRing(voice: .playback, showsPlaybackRing: true))
        #expect(AudioProgressRingRecipe.showsPercent(voice: .playback, showsPlaybackRing: true))
    }

    // MARK: - Le titre d'un fichier

    @Test("un fichier s'intitule par son nom seul ; sans nom, « Fichier audio »")
    @MainActor
    func heading_file_showsItsNameOrTheKind() {
        let named = AudioKindPresentation.Heading.file(name: "Réunion.m4a")
        #expect(named.title == "Réunion.m4a")
        #expect(named.symbol == nil, "ni glyphe ni nature redits à côté du nom")
        #expect(named.accessibilityTitle.hasSuffix("Réunion.m4a"))
        #expect(named.accessibilityTitle != named.title, "la nature passe au lecteur d'écran")
        let unnamed = AudioKindPresentation.Heading.file(name: "  ")
        #expect(unnamed.title == unnamed.kindTitle)
        #expect(!unnamed.title.isEmpty)
    }

    // MARK: - Le décompte

    @Test("l'horloge décroît : « −m:ss », bornée à zéro, muette sans durée")
    func remainingLabel_countsDownSignedAndBounded() {
        #expect(AudioWaveformChipLaw.remainingLabel(total: 90, elapsed: 83, locale: en) == "\u{2212}0:07")
        #expect(AudioWaveformChipLaw.remainingLabel(total: 90, elapsed: 95, locale: en) == "\u{2212}0:00")
        #expect(AudioWaveformChipLaw.remainingLabel(total: 83, elapsed: 0, locale: en) == "\u{2212}1:23")
        #expect(AudioWaveformChipLaw.remainingLabel(total: 0, elapsed: 0, locale: en) == nil)
        #expect(AudioWaveformChipLaw.remainingLabel(total: .nan, elapsed: 0, locale: en) == nil)
    }

    // MARK: - La géométrie de la capsule

    @Test("la capsule est allongée : 16 à 20 pt de haut, rayon à mi-hauteur")
    func capsule_isAnElongatedCapsule() {
        #expect((16...20).contains(AudioProgressCapsuleGeometry.height))
        #expect(AudioProgressCapsuleGeometry.cornerRadius == AudioProgressCapsuleGeometry.height / 2)
    }

    @Test("le remplissage mesure exactement la part lue, sans largeur minimale")
    func capsule_fillWidth_isExactlyTheFraction() {
        #expect(AudioProgressCapsuleGeometry.fillWidth(fraction: 0, width: 200) == 0)
        #expect(abs(AudioProgressCapsuleGeometry.fillWidth(fraction: 0.01, width: 200) - 2) < 1e-9)
        #expect(AudioProgressCapsuleGeometry.fillWidth(fraction: 0.5, width: 200) == 100)
        #expect(AudioProgressCapsuleGeometry.fillWidth(fraction: 1.4, width: 200) == 200)
        #expect(AudioProgressCapsuleGeometry.fillWidth(fraction: -1, width: 200) == 0)
        #expect(AudioProgressCapsuleGeometry.fillWidth(fraction: .nan, width: 200) == 0)
        #expect(AudioProgressCapsuleGeometry.fillWidth(fraction: 0.5, width: 0) == 0)
    }

    @Test("en écriture de droite à gauche, le remplissage et le frottement changent de côté ENSEMBLE")
    func capsule_rightToLeft_mirrorsFillAndScrubTogether() {
        #expect(AudioProgressCapsuleGeometry.fillOriginX(fraction: 0.25, width: 200, isRightToLeft: false) == 0)
        #expect(AudioProgressCapsuleGeometry.fillOriginX(fraction: 0.25, width: 200, isRightToLeft: true) == 150)
        #expect(AudioProgressCapsuleGeometry.scrubFraction(locationX: 150, width: 200, isRightToLeft: true) == 0.25)
        #expect(AudioProgressCapsuleGeometry.scrubFraction(locationX: 50, width: 200, isRightToLeft: false) == 0.25)
    }

    @Test("la feuille compare au pixel : même pixel, égales ; pixel suivant, différentes")
    func capsule_quantized_comparesAtThePixel() {
        #expect(AudioProgressCapsuleGeometry.quantized(0.5000) == AudioProgressCapsuleGeometry.quantized(0.5004))
        #expect(AudioProgressCapsuleGeometry.quantized(0.5000) != AudioProgressCapsuleGeometry.quantized(0.5030))
        #expect(AudioProgressCapsuleGeometry.comparisonSteps > 50, "plus fin que le pas de l'anneau")
    }

    // MARK: - Le spectre

    @Test("la trame de l'instant : ⌊temps / pas⌋, bornée au son, nulle sans trame")
    func spectrum_frameIndex_followsThePlayhead() {
        #expect(AudioSpectrumLaw.frameIndex(time: 0, hop: 0.05, frameCount: 100) == 0)
        #expect(AudioSpectrumLaw.frameIndex(time: 1.02, hop: 0.05, frameCount: 100) == 20)
        #expect(AudioSpectrumLaw.frameIndex(time: 60, hop: 0.05, frameCount: 100) == 99)
        #expect(AudioSpectrumLaw.frameIndex(time: 1, hop: 0.05, frameCount: 0) == nil)
        #expect(AudioSpectrumLaw.frameIndex(time: .nan, hop: 0.05, frameCount: 10) == 0)
    }

    @Test("le pas s'allonge pour un son long : la mémoire reste bornée")
    func spectrum_hop_isBoundedInMemory() {
        #expect(AudioSpectrumLaw.hop(duration: 30) == AudioSpectrumLaw.minimumHop)
        let long = 3 * 3_600.0
        #expect(Int(long / AudioSpectrumLaw.hop(duration: long)) <= AudioSpectrumLaw.maximumFrames)
    }

    @Test("120 bandes deviennent 32 barres, chacune la plus forte de celles qu'elle couvre")
    func spectrum_bars_reduceByPeak() {
        var bands = [Float](repeating: 0, count: TalkieSpectrumAnalyzer.bandCount)
        bands[0] = 0.8
        bands[119] = 0.6
        bands[60] = .nan
        bands[61] = 3
        let bars = AudioSpectrumLaw.bars(bands: bands)
        #expect(bars.count == AudioSpectrumLaw.barCount)
        #expect(bars.first == 0.8)
        #expect(bars.last == 0.6)
        #expect(bars.allSatisfy { $0.isFinite && (0...1).contains($0) })
        #expect(bars.contains(1))
    }

    @Test("au repos, le spectre moyen ; sans son, une ligne de base")
    func spectrum_restingFrame_isTheMean() {
        let resting = AudioSpectrumLaw.restingFrame(frames: [[0.2, 0.4], [0.4, 0.0]], count: 2)
        #expect(abs(resting[0] - 0.3) < 1e-6)
        #expect(abs(resting[1] - 0.2) < 1e-6)
        #expect(AudioSpectrumLaw.restingFrame(frames: []) == [Float](repeating: 0, count: AudioSpectrumLaw.barCount))
    }

    @Test("entre deux tics, la tête avance au temps réel écoulé, à la vitesse, bornée ; au repos elle reste")
    func spectrum_interpolatedTime_isRealElapsedAndBounded() {
        let tick = Date(timeIntervalSinceReferenceDate: 1_000)
        let single = AudioSpectrumLaw.interpolatedTime(reported: 10, reportedAt: tick, now: tick.addingTimeInterval(0.03),
                                                       isPlaying: true, rate: 1)
        #expect(abs(single - 10.03) < 1e-6)
        let double = AudioSpectrumLaw.interpolatedTime(reported: 10, reportedAt: tick, now: tick.addingTimeInterval(0.02),
                                                       isPlaying: true, rate: 2)
        #expect(abs(double - 10.04) < 1e-6)
        #expect(AudioSpectrumLaw.interpolatedTime(reported: 10, reportedAt: tick, now: tick.addingTimeInterval(5),
                                                  isPlaying: true, rate: 1) == 10 + AudioSpectrumLaw.maximumLead)
        #expect(AudioSpectrumLaw.interpolatedTime(reported: 10, reportedAt: tick, now: tick.addingTimeInterval(5),
                                                  isPlaying: false, rate: 1) == 10)
    }

    @Test("« Réduire les animations » : dix images par seconde, une seule loi")
    func spectrum_reducedMotion_isTenFramesPerSecond() {
        #expect(AudioSpectrumLaw.reducedMotionFrameInterval == 0.1)
        #expect(abs(AudioSpectrumLaw.meanLevel(bands: [0.2, 0.4, .nan, 2]) - 0.4) < 1e-6)
    }

    @Test("une barre de spectre se pose sur la ligne de base, sans jamais dépasser la bande")
    func spectrum_barHeight_staysOnTheBaseline() {
        #expect(AudioSpectrumBarsGeometry.barHeight(level: 0, maxHeight: 28) == AudioSpectrumBarsGeometry.minimumHeight)
        #expect(AudioSpectrumBarsGeometry.barHeight(level: 0.5, maxHeight: 28) == 14)
        #expect(AudioSpectrumBarsGeometry.barHeight(level: 9, maxHeight: 28) == 28)
    }

    // MARK: - La palette unique

    private func repoFile(_ relativePath: String) -> String? {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent().deletingLastPathComponent()
        return try? String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
    }

    @Test("la palette des fréquences est déclarée une fois : grave orange → aigu bleu, le tour reboucle")
    func palette_isDeclaredOnce() throws {
        #expect(TalkieSpectrumPalette.stops == [MeeshyColors.orange500, MeeshyColors.amber500,
                                                MeeshyColors.info, MeeshyColors.blue500])
        #expect(TalkieSpectrumPalette.conic.stops.count == TalkieSpectrumPalette.stops.count + 1)
        let stopsLiteral = "MeeshyColors.orange500, MeeshyColors.amber500, MeeshyColors.info, MeeshyColors.blue500"
        let consumers = [
            "apps/ios/Meeshy/Features/Talkie/TalkieBubbleLaw.swift",
            "packages/MeeshySDK/Sources/MeeshyUI/Media/AudioSpectrumTrack.swift",
        ]
        for path in consumers {
            let text = try #require(repoFile(path), "\(path) introuvable")
            #expect(!text.contains(stopsLiteral), "\(path) redéclare les arrêts de la palette")
            #expect(text.contains("TalkieSpectrumPalette."), "\(path) doit projeter la palette unique")
        }
    }
}
