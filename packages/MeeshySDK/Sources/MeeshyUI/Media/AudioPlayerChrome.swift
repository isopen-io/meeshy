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
    /// glyphes/drapeaux de traduction, transcription entière.
    case flatFocused
}

/// Plan PUR de la tenue — décide QUI apparaît, jamais comment. Extrait en
/// type valeur testable (même patron que `AudioProgressDisplay`).
nonisolated public struct AudioPlayerChromePlan: Equatable, Sendable {
    public let showsCardBackground: Bool
    public let showsRightChips: Bool
    public let showsLanguageStrip: Bool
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
    /// Coupe du bloc karaoké, en MOTS — `nil` = pas de coupe (tenue minimale,
    /// qui n'a pas de karaoké mais une citation statique déjà bornée en
    /// lignes). Directive 2026-08-24 : « la transcription d'un audio limitée
    /// à quelques trentaine de mots, et un bouton voir plus qui affiche cela
    /// en plein écran ». C'est une coupe sur les SEGMENTS, jamais un
    /// `lineLimit` : le karaoké surligne des segments, borner la hauteur du
    /// bloc laisserait le surlignage courir hors champ.
    public let transcriptionWordLimit: Int?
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
            showsLanguageStrip: false,
            showsTranscribeCTA: false,
            rendersFlatTranscription: rendersFlatTranscription,
            flatTranscriptionLineLimit: flatTranscriptionLineLimit,
            flatTranscriptionFollowsPlayback: flatTranscriptionFollowsPlayback,
            transcriptionWordLimit: transcriptionWordLimit,
            showsOnlyProgress: true,
            drawsFrame: drawsFrame
        )
    }

    /// La même tenue sans cadre à elle : ni fond, ni bord ; ses marges restent.
    public func unframed() -> AudioPlayerChromePlan {
        AudioPlayerChromePlan(
            showsCardBackground: showsCardBackground,
            showsRightChips: showsRightChips,
            showsLanguageStrip: showsLanguageStrip,
            showsTranscribeCTA: showsTranscribeCTA,
            rendersFlatTranscription: rendersFlatTranscription,
            flatTranscriptionLineLimit: flatTranscriptionLineLimit,
            flatTranscriptionFollowsPlayback: flatTranscriptionFollowsPlayback,
            transcriptionWordLimit: transcriptionWordLimit,
            showsOnlyProgress: showsOnlyProgress,
            drawsFrame: false
        )
    }

    /// La trentaine de mots — coupe de la RANGÉE PLATE seule.
    ///
    /// La tenue carte (mode bulles) garde son dépliage en ligne à 255
    /// caractères : il convient là où la bulle a déjà sa carte pour
    /// s'étendre (arbitrage user 2026-08-24, « la transcription en mode
    /// bulle est déjà ok comme ça »). C'est la rangée plate qui n'a pas
    /// cette place — d'où le renvoi au plein écran plutôt qu'un dépliage
    /// qui repousserait tout le fil.
    public static let standardTranscriptionWordLimit = 30

    public init(
        showsCardBackground: Bool,
        showsRightChips: Bool,
        showsLanguageStrip: Bool,
        showsTranscribeCTA: Bool,
        rendersFlatTranscription: Bool,
        flatTranscriptionLineLimit: Int?,
        flatTranscriptionFollowsPlayback: Bool = false,
        transcriptionWordLimit: Int? = nil,
        showsOnlyProgress: Bool = false,
        drawsFrame: Bool? = nil
    ) {
        self.showsCardBackground = showsCardBackground
        self.showsRightChips = showsRightChips
        self.showsLanguageStrip = showsLanguageStrip
        self.showsTranscribeCTA = showsTranscribeCTA
        self.rendersFlatTranscription = rendersFlatTranscription
        self.flatTranscriptionLineLimit = flatTranscriptionLineLimit
        self.flatTranscriptionFollowsPlayback = flatTranscriptionFollowsPlayback
        self.transcriptionWordLimit = transcriptionWordLimit
        self.showsOnlyProgress = showsOnlyProgress
        self.drawsFrame = drawsFrame ?? showsCardBackground
    }

    public static func plan(for chrome: AudioPlayerChrome) -> AudioPlayerChromePlan {
        switch chrome {
        case .card:
            return AudioPlayerChromePlan(
                showsCardBackground: true,
                showsRightChips: true,
                showsLanguageStrip: true,
                showsTranscribeCTA: true,
                rendersFlatTranscription: false,
                flatTranscriptionLineLimit: nil
            )
        case .flatMinimal:
            return AudioPlayerChromePlan(
                showsCardBackground: false,
                showsRightChips: false,
                showsLanguageStrip: false,
                showsTranscribeCTA: false,
                rendersFlatTranscription: true,
                flatTranscriptionLineLimit: 2
            )
        case .flatFocused:
            return AudioPlayerChromePlan(
                showsCardBackground: false,
                showsRightChips: true,
                showsLanguageStrip: true,
                showsTranscribeCTA: true,
                rendersFlatTranscription: true,
                flatTranscriptionLineLimit: nil,
                flatTranscriptionFollowsPlayback: true,
                transcriptionWordLimit: standardTranscriptionWordLimit
            )
        }
    }
}
