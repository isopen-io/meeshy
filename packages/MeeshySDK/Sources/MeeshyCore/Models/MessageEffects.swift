import Foundation

// MARK: - MessageEffectFlags (OptionSet — single UInt32 bitfield)
// Bit assignments are the source of truth shared with packages/shared/types/message-effect-flags.ts

public struct MessageEffectFlags: OptionSet, Codable, Sendable, Hashable {
    public let rawValue: UInt32
    public init(rawValue: UInt32) { self.rawValue = rawValue }

    // Axe 1: Comportement de cycle de vie (bits 0-7)
    public static let ephemeral  = MessageEffectFlags(rawValue: 1 << 0)
    public static let blurred    = MessageEffectFlags(rawValue: 1 << 1)
    public static let viewOnce   = MessageEffectFlags(rawValue: 1 << 2)
    /// Flamme-œil (#8302) : toujours avec `.ephemeral`, sans durée — le message
    /// disparaît chez chaque lecteur quand il l'a vu puis a quitté la conversation.
    public static let ephemeralAfterRead = MessageEffectFlags(rawValue: 1 << 3)

    // Axe 2: Effets visuels d'apparition — one-shot (bits 8-15)
    public static let shake      = MessageEffectFlags(rawValue: 1 << 8)
    public static let zoom       = MessageEffectFlags(rawValue: 1 << 9)
    public static let explode    = MessageEffectFlags(rawValue: 1 << 10)
    public static let confetti   = MessageEffectFlags(rawValue: 1 << 11)
    public static let fireworks  = MessageEffectFlags(rawValue: 1 << 12)
    public static let waoo       = MessageEffectFlags(rawValue: 1 << 13)

    // Axe 3: Effets visuels persistants (bits 16-23)
    public static let glow       = MessageEffectFlags(rawValue: 1 << 16)
    public static let pulse      = MessageEffectFlags(rawValue: 1 << 17)
    public static let rainbow    = MessageEffectFlags(rawValue: 1 << 18)
    public static let sparkle    = MessageEffectFlags(rawValue: 1 << 19)

    // Convenience masks
    public static let lifecycleMask: MessageEffectFlags   = [.ephemeral, .ephemeralAfterRead, .blurred, .viewOnce]
    public static let appearanceMask: MessageEffectFlags   = [.shake, .zoom, .explode, .confetti, .fireworks, .waoo]
    public static let persistentMask: MessageEffectFlags   = [.glow, .pulse, .rainbow, .sparkle]

    public var hasLifecycleEffect: Bool { !intersection(.lifecycleMask).isEmpty }
    public var hasAppearanceEffect: Bool { !intersection(.appearanceMask).isEmpty }
    public var hasPersistentEffect: Bool { !intersection(.persistentMask).isEmpty }
    /// Un EFFET, pas un attribut de présentation : le palier de taille du texte (bits 20 à 22) n'en est pas un.
    public var hasAnyEffect: Bool { !subtracting(.textScaleMask).isEmpty }
    /// Le nombre d'effets posés, palier de taille exclu.
    public var effectCount: Int { subtracting(.textScaleMask).rawValue.nonzeroBitCount }

    /// Les trois bits du palier de taille du texte (#23152), libres sur l'axe persistant.
    public static let textScaleMask = MessageEffectFlags(rawValue: 0b111 << MessageTextScale.shift)

    /// Le palier de taille du texte envoyé, de `MessageTextScale.minStep` à `maxStep` ; 0 par défaut.
    public var textScaleStep: Int {
        get { MessageTextScale.step(code: Int((rawValue & Self.textScaleMask.rawValue) >> MessageTextScale.shift)) }
        set {
            let code = UInt32(MessageTextScale.code(step: newValue)) << MessageTextScale.shift
            self = MessageEffectFlags(rawValue: (rawValue & ~Self.textScaleMask.rawValue) | code)
        }
    }
}

// MARK: - MessageEffects (flags + parameters)

public struct MessageEffects: Codable, Sendable, Hashable {
    public var flags: MessageEffectFlags

    // Lifecycle parameters
    public var ephemeralDuration: Int?
    public var maxViewOnceCount: Int?
    public var blurRevealDuration: TimeInterval?

    // Appearance parameters
    public var zoomScale: Double?
    public var explodeStyle: ExplodeStyle?

    // Persistent parameters
    public var glowIntensity: Double?
    public var pulseFrequency: Double?
    public var rainbowColors: [String]?
    public var sparkleIntensity: Double?

    public init(flags: MessageEffectFlags = [],
                ephemeralDuration: Int? = nil,
                maxViewOnceCount: Int? = nil,
                blurRevealDuration: TimeInterval? = nil,
                zoomScale: Double? = nil,
                explodeStyle: ExplodeStyle? = nil,
                glowIntensity: Double? = nil,
                pulseFrequency: Double? = nil,
                rainbowColors: [String]? = nil,
                sparkleIntensity: Double? = nil) {
        self.flags = flags
        self.ephemeralDuration = ephemeralDuration
        self.maxViewOnceCount = maxViewOnceCount
        self.blurRevealDuration = blurRevealDuration
        self.zoomScale = zoomScale
        self.explodeStyle = explodeStyle
        self.glowIntensity = glowIntensity
        self.pulseFrequency = pulseFrequency
        self.rainbowColors = rainbowColors
        self.sparkleIntensity = sparkleIntensity
    }

    public static let none = MessageEffects()
    public var hasAnyEffect: Bool { flags.hasAnyEffect }
    /// Des bits à transmettre — effets OU palier de taille du texte (#23152) : c'est ce que l'envoi lit.
    public var carriesFlags: Bool { !flags.isEmpty }

    /// Ce qu'il faut RÉELLEMENT rendre pour ce message, ici et maintenant.
    ///
    /// Règle pure, partagée par toutes les surfaces (bulle de conversation,
    /// commentaire de post, commentaire de story) — voir `MessageEffectPlan`.
    public func playbackPlan(reduceMotion: Bool) -> MessageEffectPlan {
        MessageEffectPlan(effects: self, reduceMotion: reduceMotion)
    }
}

// MARK: - MessageEffectPlan (règle de lecture — pure, sans dépendance UI)

/// Décide quels effets d'un message doivent être rendus à un instant donné.
///
/// Deux entrées, aucune dépendance : les flags du message et la préférence
/// système « Réduire les animations ». Séparé des `ViewModifier` pour être
/// testable sans SwiftUI, et partagé pour que les trois surfaces qui affichent
/// des effets (conversation, commentaires de post, commentaires de story) ne
/// puissent pas diverger.
///
/// **Un effet d'apparition joue une fois PAR AFFICHAGE À L'ÉCRAN**, pas une
/// fois par message. C'est l'horloge d'AFFICHAGE, celle du flou qui se
/// déclenche à l'ouverture — et non celle de RÉCEPTION, qui pilote le compteur
/// d'un message éphémère dès son arrivée. Rouvrir la conversation, ou faire
/// revenir la bulle à l'écran, rejoue l'effet ; ce plan ne porte donc aucune
/// mémoire, exactement comme `BubbleBlurRevealController`. « Une fois » borne
/// l'effet à une seule exécution PENDANT un affichage : il ne boucle pas.
///
/// **Sous `reduceMotion`, le message ne perd pas son intention, il perd son
/// mouvement** : aucune apparition one-shot ne joue, et seuls les effets
/// persistants qui gardent un sens en rendu FIXE survivent (halo, bordure
/// arc-en-ciel). `pulse` et `sparkle` sont du mouvement pur — sans animation
/// ils ne veulent plus rien dire — donc ils sont retirés plutôt que figés.
public struct MessageEffectPlan: Equatable, Sendable {

    /// Effets persistants qui gardent du sens sans animation.
    public static let reduceMotionSafeMask: MessageEffectFlags = [.glow, .rainbow]

    /// Effets d'apparition one-shot à jouer à chaque venue à l'écran.
    public let appearance: MessageEffectFlags
    /// Effets persistants à rendre en continu.
    public let persistent: MessageEffectFlags
    /// `false` sous `reduceMotion` : les effets persistants sont rendus FIXES
    /// (pas de `repeatForever`), sans être supprimés.
    public let animatesPersistent: Bool

    public init(effects: MessageEffects, reduceMotion: Bool) {
        let requestedAppearance = effects.flags.intersection(.appearanceMask)
        let requestedPersistent = effects.flags.intersection(.persistentMask)

        appearance = reduceMotion ? MessageEffectFlags() : requestedAppearance
        persistent = reduceMotion
            ? requestedPersistent.intersection(Self.reduceMotionSafeMask)
            : requestedPersistent
        animatesPersistent = !reduceMotion
    }

    /// `true` quand il n'y a strictement rien à rendre — l'appelant DOIT alors
    /// laisser sa vue intacte plutôt que l'envelopper dans des modifiers inertes
    /// (cas de l'écrasante majorité des messages, `effectFlags == 0`).
    public var isEmpty: Bool { appearance.isEmpty && persistent.isEmpty }

    public func plays(_ flag: MessageEffectFlags) -> Bool {
        !appearance.intersection(flag).isEmpty || !persistent.intersection(flag).isEmpty
    }
}

// MARK: - Supporting Enums

public enum ExplodeStyle: String, Codable, Sendable, CaseIterable {
    case burst, shatter, dissolve
}

/// **La taille du texte envoyé** (#23152) — miroir de `packages/shared/types/message-text-scale.ts`.
///
/// Un PALIER, jamais un flottant libre : il se rend pareil sur les trois plateformes et reste RELATIF à la
/// taille de texte du lecteur. Il loge sur trois bits libres de l'axe persistant de `effectFlags` (20 à 22),
/// que la passerelle persiste et sert déjà partout ; un ancien client les ignore. Code 0 = défaut, 1 à 6 = les
/// paliers non nuls, 7 réservé (lu comme le défaut).
public enum MessageTextScale {
    public static let shift: UInt32 = 20
    public static let minStep = -2
    public static let maxStep = 4
    public static let steps = Array(minStep...maxStep)
    /// La course verticale du doigt qui fait passer d'un palier au suivant, en points.
    public static let stepDistance: Double = 28

    private static let nonDefaultSteps = [-2, -1, 1, 2, 3, 4]
    private static let factors: [Int: Double] = [-2: 0.8, -1: 0.9, 0: 1, 1: 1.25, 2: 1.5, 3: 2, 4: 2.5]

    public static func factor(_ step: Int) -> Double { factors[clamped(step)] ?? 1 }

    /// Le facteur d'un COMMENTAIRE (#24745) : la moitié de l'écart d'un message à la
    /// taille de base, de 0,9 à 1,75. Miroir de `commentTextScaleFactor` (`message-text-scale.ts`).
    public static func commentFactor(_ step: Int) -> Double { 1 + (factor(step) - 1) / 2 }

    /// Glisser vers le HAUT (translation négative) agrandit, vers le BAS réduit.
    public static func step(forVerticalTranslation translation: Double) -> Int {
        clamped(Int((-translation / stepDistance).rounded()))
    }

    static func clamped(_ step: Int) -> Int { min(max(step, minStep), maxStep) }

    static func code(step: Int) -> Int {
        nonDefaultSteps.firstIndex(of: clamped(step)).map { $0 + 1 } ?? 0
    }

    static func step(code: Int) -> Int {
        (1...nonDefaultSteps.count).contains(code) ? nonDefaultSteps[code - 1] : 0
    }
}
