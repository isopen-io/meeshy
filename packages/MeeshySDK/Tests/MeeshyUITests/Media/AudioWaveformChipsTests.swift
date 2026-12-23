import Foundation
import SwiftUI
import Testing
@testable import MeeshyUI

/// **Le compteur de la bulle vocale dit la durée au repos et la décompte en
/// lecture** (#18421, directives porteur du 2026-11-14) ; **le pourcentage a
/// quitté ce texte pour la commande** (#21526, directive du 2026-12-04), et se
/// pose en petit sous son anneau (#21749, directive du 2026-12-05). La loi des
/// libellés est pure ; les vues la composent.
@Suite("AudioWaveformChips")
struct AudioWaveformChipsTests {

    private let fr = Locale(identifier: "fr_FR")
    private let en = Locale(identifier: "en_US")

    // MARK: - Le libellé de décompte

    @Test("en lecture : le temps qui reste, seul — ni temps lu, ni pourcentage redit")
    func countdownLabel_readsRemainingOnly() {
        let english = AudioWaveformChipLaw.countdownLabel(total: 60, elapsed: 12, locale: en)
        #expect(english == "0:48")
        #expect(AudioWaveformChipLaw.countdownLabel(total: 60, elapsed: 12, locale: fr) == "0:48")
    }

    @Test("le pourcentage est borné à 0…100 et arrondi à l'entier le plus proche")
    func percentage_isBoundedAndRounded() {
        #expect(AudioWaveformChipLaw.percentage(-0.3) == 0)
        #expect(AudioWaveformChipLaw.percentage(1.7) == 100)
        #expect(AudioWaveformChipLaw.percentage(0.374) == 37)
        #expect(AudioWaveformChipLaw.percentage(0.376) == 38)
        #expect(AudioWaveformChipLaw.percentage(0.994) == 99)
        #expect(AudioWaveformChipLaw.percentage(.nan) == 0)
        #expect(AudioWaveformChipLaw.percentage(.infinity) == 100)
    }

    @Test("le reste ne descend jamais sous zéro, et une durée inconnue rend zéro")
    func remaining_isClamped() {
        #expect(AudioWaveformChipLaw.remaining(total: 65, elapsed: 65) == 0)
        #expect(AudioWaveformChipLaw.remaining(total: 65, elapsed: 80) == 0)
        #expect(AudioWaveformChipLaw.remaining(total: 65, elapsed: -3) == 65)
        #expect(AudioWaveformChipLaw.remaining(total: .nan, elapsed: 3) == 0)
    }

    @Test("une lecture finie dit 0:00 et 100 %")
    func countdownLabel_atTheEnd() {
        #expect(AudioWaveformChipLaw.countdownLabel(total: 65, elapsed: 65, locale: en) == "0:00")
        #expect(AudioWaveformChipLaw.ringPercent(fraction: 1, total: 65) == 100)
    }

    @Test("le compteur dit la durée au repos et décompte dès qu'un avancement existe")
    func label_restThenCountdown() {
        #expect(AudioWaveformChipLaw.label(total: 65, elapsed: 0, fraction: 0, locale: en) == "1:05")
        #expect(AudioWaveformChipLaw.label(total: 65, elapsed: 5, fraction: 5.0 / 65, locale: en) == "1:00")
        #expect(AudioWaveformChipLaw.label(total: 0, elapsed: 0, fraction: 0, locale: en) == nil)
        #expect(!AudioWaveformChipLaw.isCountingDown(elapsed: 0, fraction: .nan))
    }

    // MARK: - Le libellé de durée

    @Test("la durée se lit en horloge, et se tait quand elle est inconnue")
    func durationLabel_clockOrSilence() {
        #expect(AudioWaveformChipLaw.durationLabel(total: 65, locale: en) == "1:05")
        #expect(AudioWaveformChipLaw.durationLabel(total: 0, locale: en) == nil)
        #expect(AudioWaveformChipLaw.durationLabel(total: -3, locale: en) == nil)
        #expect(AudioWaveformChipLaw.durationLabel(total: .nan, locale: en) == nil)
    }

    // MARK: - Les vues sont des valeurs

    @Test("le compteur se compare sur ses valeurs")
    @MainActor
    func counter_equality() {
        let a = AudioWaveformCounter(total: 60, elapsed: 12, fraction: 0.2, isCompact: false, isDark: true)
        let b = AudioWaveformCounter(total: 60, elapsed: 12, fraction: 0.2, isCompact: false, isDark: true)
        let moved = AudioWaveformCounter(total: 60, elapsed: 13, fraction: 0.21, isCompact: false, isDark: true)
        #expect(a == b)
        #expect(a != moved)
    }

    @Test("le pourcentage se compare sur sa valeur, et sur la présence de l'affordance plein écran")
    @MainActor
    func percentBadge_equality() {
        let plain = AudioProgressPercentBadge(percent: 37, isDark: true, onOpenFullscreen: nil)
        #expect(plain == AudioProgressPercentBadge(percent: 37, isDark: true, onOpenFullscreen: nil))
        #expect(plain != AudioProgressPercentBadge(percent: 38, isDark: true, onOpenFullscreen: nil))
        #expect(plain != AudioProgressPercentBadge(percent: 37, isDark: true, onOpenFullscreen: {}))
        #expect(plain != AudioProgressPercentBadge(percent: 37, playbackPercent: 0, isDark: true, onOpenFullscreen: nil),
                "ce qui est écrit (un transfert) et ce qui est dit (la lecture) se comparent tous deux")
    }

    @Test("un texte contouré est une valeur : même texte, même tenue ⇒ égal")
    @MainActor
    func outlinedText_equality() {
        #expect(AudioOutlinedText(text: "0:48", size: 10, isDark: true) == AudioOutlinedText(text: "0:48", size: 10, isDark: true))
        #expect(AudioOutlinedText(text: "0:48", size: 10, isDark: true) != AudioOutlinedText(text: "0:47", size: 10, isDark: true))
    }

    // MARK: - Le lecteur compose le kit

    private func source(_ relativePath: String) throws -> String {
        let root = URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent().deletingLastPathComponent()
            .deletingLastPathComponent().deletingLastPathComponent()
        return try String(contentsOf: root.appendingPathComponent(relativePath), encoding: .utf8)
    }

    @Test("le compteur vit au CENTRE de l'onde, contouré, sans fond ni toucher ; les temps ne vivent plus dessous")
    func player_mountsTheCounterOnTheWaveform() throws {
        let player = try source("Sources/MeeshyUI/Media/AudioPlayerView.swift")
        #expect(player.contains(".overlay(alignment: .center) { if showsProgressText, kindPresentation.ornaments.showsCenterCounter { waveformCounter } }"),
                "le compteur contouré ne se pose que sur l'onde (#21694)")
        #expect(!player.contains("waveformChips"), "la puce de verre a quitté l'onde (#21526)")
        #expect(!player.contains("var timeRow"))
        #expect(!player.contains("AudioPlayerChipsColumn"))
        let counter = try source("Sources/MeeshyUI/Media/AudioWaveformChips.swift")
        #expect(counter.contains("AudioOutlinedText("))
        #expect(!counter.contains(".meeshyGlass("), "un texte contouré, pas une puce")
    }

    @Test("aucun compteur de temps lu, et le pourcentage n'est écrit qu'une fois : sous l'anneau")
    func counter_hasNoElapsedCounterNorPercent() throws {
        let chips = try source("Sources/MeeshyUI/Media/AudioWaveformChips.swift")
        #expect(!chips.contains("progressLabel("))
        #expect(!chips.contains("\" · \""))
        #expect(AudioWaveformChipLaw.label(total: 60, elapsed: 12, fraction: 0.2, locale: en)?.contains("%") == false)
    }

    @Test("au repos, aucun pourcentage, et sa place reste réservée : la rangée ne saute pas quand la lecture démarre (#21889)")
    func playControl_hidesTheRestingPercent_withoutMovingTheRow() throws {
        let control = try source("Sources/MeeshyUI/Media/AudioPlayerPlayControl.swift")
        #expect(control.contains("isLive: isLive,"), "la commande dit à la loi si la lecture est vive")
        #expect(control.contains("rowReserve(lines: reservedPercentLines"))
    }

    @Test("le pourcentage est en petit au-dessus du bouton, et c'est lui qui ouvre le plein écran (#21749, #26102)")
    func playControl_carriesThePercentAboveTheButton() throws {
        let control = try source("Sources/MeeshyUI/Media/AudioPlayerPlayControl.swift")
        #expect(control.contains("AudioProgressPercentBadge("))
        #expect(!control.contains("percentAnchor"), "pas d'ancre à part : le pourcentage se pose sur le haut du disque")
        #expect(!control.contains(".overlay { percentBadge }"), "le pourcentage n'est plus posé sur le disque")
        #expect(control.contains("bottomInset: CGFloat(recipe.percentTouchReach)"), "la cible descend jusqu'au cadre du bouton, sans y entrer")
        #expect(control.contains(".frame(width: CGFloat(recipe.discDiameter))"), "la cible large ne change pas la colonne du disque")
        #expect(control.contains("let discCenter = CGFloat(recipe.discDiameter) / 2"))
        #expect(control.contains(".alignmentGuide(VerticalAlignment.center) { $0[.top] + topReserve + discCenter }"),
                "le disque reste au centre de l'onde, ce qui l'entoure ne le déplace pas")
        #expect(control.contains(".alignmentGuide(VerticalAlignment.top) { $0[.bottom] }"), "le pourcentage finit au haut du disque")
        let under = try #require(control.range(of: "private var underRing: some View {"))
        #expect(!control[under.upperBound...].prefix(200).contains("percentBadge"), "plus de pourcentage en bas : seule la taille d'un transfert")
        #expect(control.contains("progress: playbackFraction, label: nil"), "l'anneau de lecture est décoratif : le bouton parle")
        #expect(control.contains("AudioProgressRingRecipe.showsRing(voice: voice, showsPlaybackRing: showsPlaybackRing)"),
                "un seul anneau à la fois, et celui de la lecture seulement si la forme le veut (#21694)")
        #expect(control.contains("AudioProgressRingRecipe.showsPercent(voice: voice, showsPlaybackRing: showsPlaybackRing)"))
        #expect(control.contains("AudioProgressRingRecipe.shownPercent("), "le pourcentage dit ce que dit l'anneau")
        let badge = try source("Sources/MeeshyUI/Media/AudioWaveformChips.swift")
        #expect(badge.contains("\"media.audio.open.fullscreen\""))
        #expect(badge.contains("lecture \\(playbackPercent)%"), "le nom accessible dit toujours la lecture")
        #expect(badge.contains(".frame(minWidth: AudioProgressRingRecipe.percentTouchMinWidth)"), "petit à l'œil, large au doigt")
        #expect(badge.contains(".padding(.bottom, bottomInset)"))
        #expect(badge.contains("size: AudioProgressRingRecipe.percentFontSize"), "en petit : la plus petite taille du système")
        #expect(badge.contains(".dynamicTypeSize(...AudioProgressRingRecipe.percentMaxDynamicTypeSize)"))
        let player = try source("Sources/MeeshyUI/Media/AudioPlayerView.swift")
        #expect(player.contains("onOpenFullscreen: openFullscreen"))
        #expect(player.contains("private var openFullscreen: (() -> Void)?"))
        #expect(player.contains("showsPlaybackRing: kindPresentation.ornaments.showsPlaybackRing"))
        #expect(player.contains("playbackFraction: displayedProgress.fraction"), "l'anneau lit la progression de l'onde")
        #expect(player.contains("return AudioWaveformChipLaw.ringPercent(fraction: displayedProgress.fraction, total: estimatedDuration)"),
                "le pourcentage lit la même progression que l'anneau, et se tait sans durée")
    }

    @Test("la commande de lecture est le bouton rond du kit, l'attente son anneau")
    func playControl_composesTheKit() throws {
        let control = try source("Sources/MeeshyUI/Media/AudioPlayerPlayControl.swift")
        #expect(control.contains("MeeshyGlassButton("))
        #expect(control.contains("MeeshyProgressRing("))
        #expect(control.contains("haptic: .none"), "l'hôte joue l'haptique, le bouton ne la double pas")
        #expect(!control.contains("LinearGradient"), "plus de disque dégradé maison")
    }

    @Test("en plein écran, le pourcentage est lu comme une VALEUR : ni bouton, ni tu à VoiceOver (#21831)")
    func percentBadge_inFullscreen_isReadAsAValue() throws {
        let chips = try source("Sources/MeeshyUI/Media/AudioWaveformChips.swift")
        let start = try #require(chips.range(of: "struct AudioProgressPercentBadge"))
        let badge = String(chips[start.lowerBound...])
        #expect(badge.contains("percentIsInteractive(inFullscreen: inFullscreen, hasFullscreen: onOpenFullscreen != nil)"),
                "le bouton n'existe que hors plein écran")
        #expect(badge.contains(".accessibilityLabel(String(localized: \"media.audio.playback\""), "nommé « Lecture »")
        #expect(badge.contains(".accessibilityValue(AudioWaveformChipLaw.percentText(percent, locale: locale))"),
                "sa valeur est le pourcentage écrit")
        #expect(!badge.contains(".accessibilityHidden("), "le pourcentage du plein écran se lit, il ne se tait pas")
    }

    @Test("une seule porte visible vers le plein écran : le titre n'ouvre que tant que le pourcentage se tait (#21831)")
    func player_mountsOneFullscreenDoorAtATime() throws {
        let player = try source("Sources/MeeshyUI/Media/AudioPlayerView.swift")
        #expect(player.contains("onOpenFullscreen: fullscreenDoor == .title ? openFullscreen : nil"),
                "le titre suit la loi de la porte, jamais la seule forme")
        #expect(player.contains("AudioProgressRingRecipe.fullscreenDoor("))
        #expect(player.contains("AudioProgressRingRecipe.writtenPercent("),
                "l'hôte lit le pourcentage ÉCRIT par la même loi que la commande")
    }
}

