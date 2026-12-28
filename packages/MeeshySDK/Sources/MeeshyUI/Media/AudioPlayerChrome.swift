import SwiftUI
import MeeshySDK

// MARK: - Chrome (tenues de rendu)

/// Tenue de rendu du player — paramètre OPAQUE : le SDK rend la tenue qu'on
/// lui tend, il ne décide JAMAIS laquelle s'applique à quelle rangée. La
/// décision (« rangée ordinaire vs rangée élue » du mode Focal) vit côté app
/// (SDK Purity — même règle que `initialTranscriptionLanguage` ci-dessous).
nonisolated public enum AudioPlayerChrome: String, Sendable, Equatable, CaseIterable {
    /// Rendu historique : carte (fond + bord), chips, bloc karaoké. Défaut de
    /// tous les sites d'appel existants.
    case card
    /// Bande NUE : play + waveform + durée, transcription à plat en italique
    /// « … » tronquée — rien d'autre.
    case flatMinimal
    /// Bande nue ENRICHIE : + vitesse, pourcentage d'avancement,
    /// transcription entière, repliée quand elle est longue.
    case flatFocused
}

/// Plan PUR de la tenue — décide QUI apparaît, jamais comment. Extrait en
/// type valeur testable (même patron que `AudioProgressDisplay`).
nonisolated public struct AudioPlayerChromePlan: Equatable, Sendable {
    public let showsCardBackground: Bool
    public let showsRightChips: Bool
    public let showsTranscribeCTA: Bool
    public let rendersFlatTranscription: Bool
    /// `nil` = transcription entière (tenue élue et carte).
    public let flatTranscriptionLineLimit: Int?
    /// La transcription à plat suit la LECTURE (segments karaoké
    /// interactifs, surlignage synchronisé) plutôt qu'un texte statique.
    /// Tenue complète seulement — la tenue minimale garde sa citation
    /// tronquée (un karaoké coupé à 2 lignes n'aurait rien à surligner
    /// passé la coupe).
    public let flatTranscriptionFollowsPlayback: Bool
    /// #21889 — la note ne dit que son AVANCEMENT : le décompte du temps
    /// restant, le pourcentage au-dessus du bouton et la durée totale. Ni
    /// transcription, ni Transcrire, ni vitesse, ni langues. Le SDK ne sait
    /// pas QUELLE note le demande (le talkie) : l'app le décide et passe
    /// `progressOnly` au lecteur (SDK Purity).
    public let showsOnlyProgress: Bool
    /// Le fond et le bord de la carte (`playerBackground`). Distinct de
    /// `showsCardBackground`, qui garde la MISE EN PAGE de la carte (ses
    /// marges) : dans une bulle, le cadre de la bulle suffit (#21889), mais
    /// le contenu garde ses marges. L'app décide via `framed`.
    public let drawsFrame: Bool

    /// Le bloc de transcription (texte, attente ou « Transcrire ») est rendu.
    public var rendersTranscription: Bool { !showsOnlyProgress }

    /// Une transcription longue se replie et se déplie sur place (#26780), en carte comme en rangée plate. La citation
    /// de la tenue minimale, bornée en lignes, n'a rien à déplier.
    public var foldsTranscription: Bool {
        rendersTranscription && (!rendersFlatTranscription || flatTranscriptionFollowsPlayback)
    }

    /// La puce de vitesse : la tenue la montre, ou la nature de l'audio
    /// l'impose (fichier audio, #21179) — jamais dans une note d'avancement.
    public func showsSpeedChip(forcesSpeed: Bool) -> Bool {
        !showsOnlyProgress && (showsRightChips || forcesSpeed)
    }

    /// La marge de la rangée de lecture, au-dessus et au-dessous du disque.
    func rowPadding(isCompact: Bool) -> CGFloat {
        guard showsCardBackground else { return AudioWaveformStripLayout.flatRowPadding }
        return isCompact ? 8 : 12
    }

    /// La marge de la rangée de part et d'autre. Sans carte, ce dont l'anneau
    /// déborde le disque : il tient dans la rangée, aucun hôte ne peut le couper (#26102).
    func rowInset(isCompact: Bool) -> CGFloat {
        guard showsCardBackground else {
            return CGFloat(AudioProgressRingRecipe.resolve(discDiameter: isCompact ? 36 : 40).overhang)
        }
        return isCompact ? 10 : 14
    }

    /// La même tenue réduite à l'avancement : son fond est gardé, tout le
    /// reste se retire.
    public func progressOnly() -> AudioPlayerChromePlan {
        AudioPlayerChromePlan(
            showsCardBackground: showsCardBackground,
            showsRightChips: false,
            showsTranscribeCTA: false,
            rendersFlatTranscription: rendersFlatTranscription,
            flatTranscriptionLineLimit: flatTranscriptionLineLimit,
            flatTranscriptionFollowsPlayback: flatTranscriptionFollowsPlayback,
            showsOnlyProgress: true,
            drawsFrame: drawsFrame
        )
    }

    /// La même tenue sans cadre à elle : ni fond, ni bord ; ses marges restent.
    public func unframed() -> AudioPlayerChromePlan {
        AudioPlayerChromePlan(
            showsCardBackground: showsCardBackground,
            showsRightChips: showsRightChips,
            showsTranscribeCTA: showsTranscribeCTA,
            rendersFlatTranscription: rendersFlatTranscription,
            flatTranscriptionLineLimit: flatTranscriptionLineLimit,
            flatTranscriptionFollowsPlayback: flatTranscriptionFollowsPlayback,
            showsOnlyProgress: showsOnlyProgress,
            drawsFrame: false
        )
    }

    public init(
        showsCardBackground: Bool,
        showsRightChips: Bool,
        showsTranscribeCTA: Bool,
        rendersFlatTranscription: Bool,
        flatTranscriptionLineLimit: Int?,
        flatTranscriptionFollowsPlayback: Bool = false,
        showsOnlyProgress: Bool = false,
        drawsFrame: Bool? = nil
    ) {
        self.showsCardBackground = showsCardBackground
        self.showsRightChips = showsRightChips
        self.showsTranscribeCTA = showsTranscribeCTA
        self.rendersFlatTranscription = rendersFlatTranscription
        self.flatTranscriptionLineLimit = flatTranscriptionLineLimit
        self.flatTranscriptionFollowsPlayback = flatTranscriptionFollowsPlayback
        self.showsOnlyProgress = showsOnlyProgress
        self.drawsFrame = drawsFrame ?? showsCardBackground
    }

    public static func plan(for chrome: AudioPlayerChrome) -> AudioPlayerChromePlan {
        switch chrome {
        case .card:
            return AudioPlayerChromePlan(
                showsCardBackground: true,
                showsRightChips: true,
                showsTranscribeCTA: true,
                rendersFlatTranscription: false,
                flatTranscriptionLineLimit: nil
            )
        case .flatMinimal:
            return AudioPlayerChromePlan(
                showsCardBackground: false,
                showsRightChips: false,
                showsTranscribeCTA: false,
                rendersFlatTranscription: true,
                flatTranscriptionLineLimit: 2
            )
        case .flatFocused:
            return AudioPlayerChromePlan(
                showsCardBackground: false,
                showsRightChips: true,
                showsTranscribeCTA: true,
                rendersFlatTranscription: true,
                flatTranscriptionLineLimit: nil,
                flatTranscriptionFollowsPlayback: true
            )
        }
    }
}
