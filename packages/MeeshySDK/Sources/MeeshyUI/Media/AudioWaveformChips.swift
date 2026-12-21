import SwiftUI
import MeeshySDK

// MARK: - La loi de la puce

/// Ce que dit le compteur posé au centre de la forme d'onde : au repos la durée
/// totale, en heures au-delà d'une heure (#21179) ; une fois la lecture partie,
/// cette durée DÉCOMPTE. Aucun compteur de temps lu (#18421). Le pourcentage a
/// quitté ce texte : il se lit sous l'anneau de la commande (#21526, #21749), par
/// la même loi (`AudioProgressRingRule.swift`). Une loi pure : la vue ne compose
/// aucun texte elle-même.
nonisolated public enum AudioWaveformChipLaw {

    /// `nil` quand la durée est inconnue : la puce ne dit pas « 0:00 ».
    public static func durationLabel(total: TimeInterval, locale: Locale = .current) -> String? {
        guard total.isFinite, total > 0 else { return nil }
        return MediaFormat.duration(total, style: .clockPromotingHours, locale: locale)
    }

    /// Le temps qui RESTE, en horloge. Le pourcentage n'y est plus : il n'est
    /// écrit qu'une fois, sous l'anneau.
    public static func countdownLabel(total: TimeInterval, elapsed: TimeInterval, locale: Locale = .current) -> String {
        MediaFormat.duration(remaining(total: total, elapsed: elapsed), style: .clockPromotingHours, locale: locale)
    }

    /// L'horloge qui DÉCROÎT d'un talkie et d'un fichier son (#21694) : « −1:23 », le signe moins typographique
    /// (U+2212), borné à « −0:00 » ; « −durée » au repos ; `nil` quand la durée est inconnue.
    public static func remainingLabel(total: TimeInterval, elapsed: TimeInterval, locale: Locale = .current) -> String? {
        guard total.isFinite, total > 0 else { return nil }
        return "\u{2212}" + countdownLabel(total: total, elapsed: elapsed, locale: locale)
    }

    /// Ce qui reste à lire, jamais négatif ; une durée inconnue rend zéro.
    public static func remaining(total: TimeInterval, elapsed: TimeInterval) -> TimeInterval {
        guard total.isFinite, elapsed.isFinite else { return 0 }
        return max(0, total - max(0, elapsed))
    }

    /// La lecture a commencé dès qu'un avancement existe : c'est là que la
    /// durée se met à décompter, et elle redevient la durée totale au retour à zéro.
    public static func isCountingDown(elapsed: TimeInterval, fraction: Double) -> Bool {
        (fraction.isFinite && fraction > 0) || (elapsed.isFinite && elapsed > 0)
    }

    /// Le compteur servi : la durée au repos, le décompte en lecture, rien quand
    /// la durée est inconnue.
    public static func label(total: TimeInterval, elapsed: TimeInterval, fraction: Double, locale: Locale = .current) -> String? {
        guard total.isFinite, total > 0 else { return nil }
        guard isCountingDown(elapsed: elapsed, fraction: fraction) else {
            return durationLabel(total: total, locale: locale)
        }
        return countdownLabel(total: total, elapsed: elapsed, locale: locale)
    }

    /// Le compteur d'une note d'AVANCEMENT (#21889) : la durée totale y est déjà
    /// écrite à droite de l'onde, donc le centre se tait au repos et ne dit que
    /// le temps qui reste une fois la lecture partie.
    public static func progressOnlyCountdown(total: TimeInterval, elapsed: TimeInterval, fraction: Double,
                                             locale: Locale = .current) -> String? {
        guard total.isFinite, total > 0, isCountingDown(elapsed: elapsed, fraction: fraction) else { return nil }
        return countdownLabel(total: total, elapsed: elapsed, locale: locale)
    }

    /// Le pourcentage entier que l'anneau affiche et que le lecteur d'écran dit :
    /// ARRONDI au plus proche, comme l'anneau du kit (K09) et le lecteur web ;
    /// borné à 0…100 (un infini se borne comme le reste), NaN vaut zéro.
    public static func percentage(_ fraction: Double) -> Int {
        guard !fraction.isNaN else { return 0 }
        return Int((max(0, min(1, fraction)) * 100).rounded())
    }
}

// MARK: - Le compteur sur l'onde

/// Le compteur d'avancement, en texte contouré au CENTRE de la forme d'onde
/// (#21526) : la durée au repos, le décompte en lecture. Sans fond, sans
/// toucher : le frottement passe dessous. Il se compare sur ses valeurs.
struct AudioWaveformCounter: View, Equatable {
    let total: TimeInterval
    let elapsed: TimeInterval
    let fraction: Double
    let isCompact: Bool
    let isDark: Bool
    /// Note d'avancement (#21889) : la durée totale vit à droite de l'onde,
    /// le centre ne dit que le décompte.
    var countsDownOnly: Bool = false

    private var text: String? {
        countsDownOnly
            ? AudioWaveformChipLaw.progressOnlyCountdown(total: total, elapsed: elapsed, fraction: fraction)
            : AudioWaveformChipLaw.label(total: total, elapsed: elapsed, fraction: fraction)
    }

    var body: some View {
        if let text {
            AudioOutlinedText(
                text: text,
                size: isCompact ? MeeshyFont.captionSize : MeeshyFont.smallSize,
                isDark: isDark
            )
            .equatable()
            .allowsHitTesting(false)
            .accessibilityHidden(true)
        }
    }
}

// MARK: - L'horloge qui décroît

/// Le temps qui reste, à côté du spectre ou à droite de la capsule (#21694), en chiffres à chasse fixe qui roulent
/// sous `MeeshyMotion`. Muette pour VoiceOver : la valeur de la piste dit déjà la position, et le lecteur d'écran ne
/// doit pas lire « moins ». Public (#21831) : le mini-lecteur et le plein écran montent LE MÊME décompte que la bulle.
public struct AudioRemainingClock: View, Equatable {
    let total: TimeInterval
    let elapsed: TimeInterval
    let isCompact: Bool
    let isDark: Bool

    public init(total: TimeInterval, elapsed: TimeInterval, isCompact: Bool, isDark: Bool) {
        self.total = total
        self.elapsed = elapsed
        self.isCompact = isCompact
        self.isDark = isDark
    }

    public var body: some View {
        if let text = AudioWaveformChipLaw.remainingLabel(total: total, elapsed: elapsed) {
            Text(text)
                .meeshyScaledFont(isCompact ? MeeshyFont.captionSize : MeeshyFont.smallSize, weight: .semibold)
                .monospacedDigit()
                .foregroundStyle(MeeshyColors.textSecondary(isDark: isDark))
                .lineLimit(1)
                .fixedSize()
                .modifier(AudioCountdownRoll())
                .meeshyMotion(.rise, value: text)
                .accessibilityHidden(true)
        }
    }
}

/// Les chiffres roulent en décomptant (iOS 17+) ; sur iOS 16, ils changent net.
private struct AudioCountdownRoll: ViewModifier {
    func body(content: Content) -> some View {
        if #available(iOS 17.0, *) {
            content.contentTransition(.numericText(countsDown: true))
        } else {
            content
        }
    }
}

// MARK: - La durée totale d'une note d'avancement

/// La durée totale, posée à droite de l'onde d'une note d'avancement (#21889) :
/// toujours là, au repos comme en lecture, pour que l'onde ne change jamais de
/// largeur quand la lecture part. Le lecteur d'écran la lit déjà dans la
/// position de l'onde (« 0:05 sur 0:09 ») : elle lui est cachée.
struct AudioWaveformTotalDuration: View, Equatable {
    let total: TimeInterval
    let isCompact: Bool
    let isDark: Bool

    var body: some View {
        if let text = AudioWaveformChipLaw.durationLabel(total: total) {
            Text(text)
                .meeshyScaledFont(isCompact ? MeeshyFont.captionSize : MeeshyFont.smallSize, weight: .semibold)
                .monospacedDigit()
                .foregroundStyle(isDark ? Color.white.opacity(0.6) : Color.black.opacity(0.5))
                .lineLimit(1)
                .fixedSize()
                .accessibilityHidden(true)
        }
    }
}

// MARK: - Le pourcentage sous l'anneau

/// Le pourcentage d'avancement, écrit en petit sous l'anneau de la commande,
/// hors de son cercle (#21526, #21749). Avec un hôte qui ouvre le plein écran,
/// et hors plein écran, c'est un bouton nommé ; sinon une VALEUR que les
/// touchers traversent (« Lecture, 37 % ») — en plein écran, jamais un bouton
/// (`percentIsInteractive`, #21831). Ses
/// glyphes sont contourés : il se lit sur la bulle claire comme sombre.
///
/// `percent` est ce qui est ÉCRIT (ce que dit l'anneau : la lecture, ou un
/// transfert en cours) ; `playbackPercent` ce que le bouton DIT, toujours la
/// lecture. Petit à l'œil, large au doigt : la cible prend la largeur d'une
/// cible de toucher et remonte de `topInset` au-dessus des glyphes, dans le
/// débord de l'anneau (`AudioProgressRingRecipe.percentTouchTopInset`), sans
/// jamais entrer dans le cadre du disque.
struct AudioProgressPercentBadge: View, Equatable {
    let percent: Int
    let playbackPercent: Int
    let isDark: Bool
    let topInset: CGFloat
    /// Le contrôle est posé dans la vue plein écran : le pourcentage n'y est
    /// qu'une valeur affichée, jamais un bouton (#21831).
    let inFullscreen: Bool
    let onOpenFullscreen: (() -> Void)?

    @Environment(\.locale) private var locale

    init(percent: Int, playbackPercent: Int? = nil, isDark: Bool, topInset: CGFloat = 0,
         inFullscreen: Bool = false, onOpenFullscreen: (() -> Void)?) {
        self.percent = percent
        self.playbackPercent = playbackPercent ?? percent
        self.isDark = isDark
        self.topInset = topInset
        self.inFullscreen = inFullscreen
        self.onOpenFullscreen = onOpenFullscreen
    }

    static func == (lhs: AudioProgressPercentBadge, rhs: AudioProgressPercentBadge) -> Bool {
        lhs.percent == rhs.percent && lhs.playbackPercent == rhs.playbackPercent && lhs.isDark == rhs.isDark
            && lhs.topInset == rhs.topInset && lhs.inFullscreen == rhs.inFullscreen
            && (lhs.onOpenFullscreen == nil) == (rhs.onOpenFullscreen == nil)
    }

    var body: some View {
        if AudioProgressRingRecipe.percentIsInteractive(inFullscreen: inFullscreen, hasFullscreen: onOpenFullscreen != nil),
           let onOpenFullscreen {
            Button(action: onOpenFullscreen) {
                glyphs
                    .padding(.horizontal, AudioProgressRingRecipe.percentTouchInset)
                    .padding(.top, topInset)
                    .frame(minWidth: AudioProgressRingRecipe.percentTouchMinWidth)
                    .contentShape(Rectangle())
            }
            .buttonStyle(.plain)
            .accessibilityLabel(String(localized: "media.audio.open.fullscreen",
                                       defaultValue: "Ouvrir en plein écran, lecture \(playbackPercent)%",
                                       bundle: .module))
            .accessibilityHint(String(localized: "media.audio.open.fullscreen.hint",
                                      defaultValue: "Affiche la vue plein écran avec les options de sauvegarde",
                                      bundle: .module))
        } else {
            glyphs
                .padding(.top, topInset)
                .allowsHitTesting(false)
                .accessibilityLabel(String(localized: "media.audio.playback", defaultValue: "Lecture", bundle: .module))
                .accessibilityValue(AudioWaveformChipLaw.percentText(percent, locale: locale))
                .accessibilityHidden(!AudioProgressRingRecipe.percentIsSpoken(inFullscreen: inFullscreen))
        }
    }

    private var glyphs: some View {
        AudioOutlinedText(
            text: AudioWaveformChipLaw.percentText(percent, locale: locale),
            size: AudioProgressRingRecipe.percentFontSize,
            isDark: isDark
        )
        .equatable()
        .dynamicTypeSize(...AudioProgressRingRecipe.percentMaxDynamicTypeSize)
    }
}
