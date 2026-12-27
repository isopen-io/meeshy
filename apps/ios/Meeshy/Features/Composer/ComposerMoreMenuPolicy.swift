import Foundation
import MeeshySDK

/// **Une entrée du menu ⋯ de la scène** (#13839).
///
/// Au repos, la scène porte Texte, Média, Sticker, Son, Dessin, Fond, Mention,
/// Lieu (#14050) et ⋯. Le reste de ce que portaient le rail gauche, la colonne
/// droite, la barre haute et le menu de débordement vit ici — rien n'a
/// disparu, tout a déménagé. L'export et l'effacement restent décidés par
/// `ComposerOverflowPolicy`, que ce menu LIT au lieu de la recopier.
nonisolated enum ComposerMoreMenuEntry: String, CaseIterable, Equatable, Sendable {
    case addSlide
    case transitions
    case visualEffect
    case backgroundFraming
    case animation
    case slideDuration
    case legend
    case hashtags
    case soundReuse
    /// « Désactiver les commentaires » (#16541) — une coche, comme la reprise du son.
    case commentsOff
    /// Permettre de garder le RENDU dans un Kernel (#22821) — une coche, éteinte par défaut.
    case allowKeeping
    case preview
    case pickBackground
    case removeBackground
    case saveToPhotos
    case share
    case clearAll

    var isDestructive: Bool { self == .clearAll }

    init(_ overflow: ComposerOverflowEntry) {
        switch overflow {
        case .preview: self = .preview
        case .pickBackground: self = .pickBackground
        case .removeBackground: self = .removeBackground
        case .saveToPhotos: self = .saveToPhotos
        case .share: self = .share
        case .clearAll: self = .clearAll
        }
    }

    /// La porte que l'entrée ouvre, quand elle en ouvre une : la même que le
    /// rail ouvrait, par le même `handleRailDoor`.
    var door: ComposerRailDoor? {
        self == .hashtags ? .hashtag : nil
    }
}

/// **Ce que ⋯ sert, et dans quel ordre** — l'ordre de la spec iOS § 4 : ce qui
/// structure la scène, puis ce qui qualifie la publication, puis l'export, et
/// l'unique entrée destructrice en dernier. Une entrée n'est servie que si
/// elle a un effet (loi 4).
nonisolated enum ComposerMoreMenuPolicy {

    struct Context: Equatable, Sendable {
        var addsSlides: Bool
        var backgroundMedia: ComposerSceneEffects.Background?
        var offeredDoors: [ComposerRailDoor]
        var overflow: [ComposerOverflowEntry]
        /// Une vidéo est composée : sa bande-son peut être reprise (#4756).
        var offersSoundReuse = false
        /// La publication part par le document et naît ouverte (#16541).
        var offersCommentSettings = false
        /// La permission de garder le rendu (#22821) : une publication qu'on CRÉE.
        var offersKeepingPermission = false
    }

    static func entries(_ context: Context) -> [ComposerMoreMenuEntry] {
        let doors = Set(context.offeredDoors)
        let scene: [ComposerMoreMenuEntry] = (context.addsSlides ? [.addSlide] : [])
            + background(context.backgroundMedia) + [.animation, .slideDuration, .legend]
        let publication = [ComposerMoreMenuEntry.hashtags]
            .filter { entree in entree.door.map(doors.contains) ?? false }
            + (context.offersSoundReuse ? [.soundReuse] : [])
            + (context.offersCommentSettings ? [.commentsOff] : [])
            + (context.offersKeepingPermission ? [.allowKeeping] : [])
        let export = context.overflow.map(ComposerMoreMenuEntry.init)
        return scene + publication + export
    }

    /// « Fond » est une entrée directe du rail (#14050) ; avec un média de
    /// fond, ses effets et son cadrage restent ici.
    private static func background(_ media: ComposerSceneEffects.Background?) -> [ComposerMoreMenuEntry] {
        guard let media else { return [] }
        let effets = ComposerSceneEffects.served(background: media).map { effet -> ComposerMoreMenuEntry in
            effet == .opening ? .transitions : .visualEffect
        }
        return effets + [.backgroundFraming]
    }

    static let slideDurationChoices: [TimeInterval] = [5, 10, 15, 30, 60]

    /// **Ce que « Durée » sert, et ce qu'il coche** : la coche dit la durée
    /// RÉELLE de la diapo, arrondie à la seconde. Une durée hors des choix
    /// (le contenu, la frise, un brouillon) paraît à son rang plutôt que de
    /// cocher son voisin.
    static func durationMenu(current: TimeInterval) -> (choices: [TimeInterval], selected: TimeInterval?) {
        guard current.isFinite, current > 0 else { return (slideDurationChoices, nil) }
        let courante = max(1, current.rounded())
        let choix = slideDurationChoices.contains(courante)
            ? slideDurationChoices
            : (slideDurationChoices + [courante]).sorted()
        return (choix, courante)
    }
}

/// Les mots de ⋯. Les entrées qui existaient déjà gardent leur clé ; celles
/// que le relevé de #13839 trouvait floues (« Enregistrer » sans dire où,
/// « Transférer » sans dire vers où) prennent une clé à elles.
nonisolated enum ComposerMoreMenuCopy {

    static func label(_ entry: ComposerMoreMenuEntry) -> String {
        if let door = entry.door { return ComposerRailCopy.label(door) }
        switch entry {
        case .addSlide:
            return String(localized: "composer.more.addSlide", defaultValue: "Ajouter une diapo", bundle: .main)
        case .transitions:
            return String(localized: "composer.more.transitions", defaultValue: "Transitions", bundle: .main)
        case .visualEffect:
            return String(localized: "composer.more.visualEffect", defaultValue: "Effet visuel", bundle: .main)
        case .backgroundFraming:
            return String(localized: "composer.more.backgroundFraming",
                          defaultValue: "Cadrage du fond", bundle: .main)
        case .animation:
            return String(localized: "composer.more.animation", defaultValue: "Animation", bundle: .main)
        case .slideDuration:
            return String(localized: "composer.more.slideDuration", defaultValue: "Durée", bundle: .main)
        case .legend:
            return String(localized: "composer.more.legend", defaultValue: "Légende", bundle: .main)
        case .soundReuse:
            return String(localized: "composer.more.soundReuse", defaultValue: "Autoriser la reprise du son", bundle: .main)
        case .commentsOff:
            return CommentSettingsToggle.Copy.disable
        case .allowKeeping:
            return KeepingPermission.Copy.allow
        case .removeBackground:
            return String(localized: "composer.more.removeBackground",
                          defaultValue: "Retirer le fond de la scène", bundle: .main)
        case .saveToPhotos:
            return String(localized: "composer.more.saveToPhotos",
                          defaultValue: "Enregistrer dans Photos", bundle: .main)
        case .share:
            return String(localized: "composer.more.share", defaultValue: "Partager hors de Meeshy", bundle: .main)
        case .pickBackground:
            return String(localized: "composer.more.pickBackground", defaultValue: "Choisir un fond", bundle: .main)
        case .preview, .clearAll:
            return ComposerOverflowCopy.label(entry == .preview ? .preview : .clearAll)
        case .hashtags:
            return ""
        }
    }

    static func icon(_ entry: ComposerMoreMenuEntry) -> String {
        if let door = entry.door { return door.symbolName }
        switch entry {
        case .addSlide: return "plus.rectangle.on.rectangle"
        case .transitions: return ComposerSceneEffect.opening.symbol
        case .visualEffect: return ComposerSceneEffect.visual.symbol
        case .backgroundFraming: return "crop"
        case .animation: return "film.stack"
        case .slideDuration: return "timer"
        case .legend: return "text.bubble"
        case .soundReuse: return "waveform"
        case .commentsOff: return CommentSettingsToggle.Copy.symbol(closed: false)
        case .allowKeeping: return KeepingPermission.Copy.symbol
        case .preview: return ComposerOverflowCopy.icon(.preview)
        case .pickBackground: return ComposerOverflowCopy.icon(.pickBackground)
        case .removeBackground: return ComposerOverflowCopy.icon(.removeBackground)
        case .saveToPhotos: return ComposerOverflowCopy.icon(.saveToPhotos)
        case .share: return ComposerOverflowCopy.icon(.share)
        case .clearAll: return ComposerOverflowCopy.icon(.clearAll)
        case .hashtags: return ""
        }
    }

    static var soundReuseHint: String {
        String(localized: "composer.more.soundReuse.hint",
               defaultValue: "D'autres personnes pourront réutiliser la bande-son des vidéos de ce post dans leurs propres publications.",
               bundle: .main)
    }

    static var commentsOffHint: String {
        String(localized: "composer.more.commentsOff.hint",
               defaultValue: "Personne ne pourra commenter cette publication. Vous pourrez les réactiver depuis son menu.",
               bundle: .main)
    }

    static var animationOn: String {
        String(localized: "composer.more.animation.on", defaultValue: "Animer la scène", bundle: .main)
    }

    static var animationTimeline: String {
        String(localized: "composer.more.animation.timeline", defaultValue: "Ouvrir la frise", bundle: .main)
    }

    static var animationOff: String {
        String(localized: "composer.more.animation.off", defaultValue: "Arrêter l'animation", bundle: .main)
    }

    static func seconds(_ value: TimeInterval) -> String {
        MediaFormat.duration(value, style: .approximateAbbreviated)
    }

    static var clearAllConfirm: String {
        String(localized: "composer.more.clearAll.confirm",
               defaultValue: "Tout effacer de la scène ?", bundle: .main)
    }
}

/// **La reprise du son d'une publication** (#4756, #8012). La passerelle verse
/// la bande-son des VIDÉOS d'une publication publique à la bibliothèque, sauf
/// REFUS explicite : l'absence vaut accord, d'où `nil` tant que l'auteur n'a
/// rien touché. Le choix n'est offert que là où il a un effet — une vidéo
/// composée (loi 4).
nonisolated enum ComposerSoundReuse {
    static func isOffered(slides: [StorySlide]) -> Bool {
        slides.contains { ($0.effects.mediaObjects ?? []).contains { $0.kind == .video } }
    }

    static func isAllowed(_ choice: Bool?) -> Bool { choice != false }

    static func toggled(_ choice: Bool?) -> Bool { !isAllowed(choice) }
}

/// **« Désactiver les commentaires » à la création** (#16541). Le choix ne
/// voyage que par le canal DOCUMENT (post, réel) : la scène d'une story publie
/// par un autre chemin, une citation part par `POST /posts/:id/repost`, et
/// l'édition passe par le menu ⋯ de la publication — rouvrir le composer
/// d'édition sur un post fermé ne doit rien rouvrir.
nonisolated enum ComposerCommentSettings {
    static func isOffered(format: ComposerFormat, origin: ComposerOrigin) -> Bool {
        switch origin {
        case .edit, .repost: return false
        default: return format == .post || format == .reel
        }
    }
}

/// **La permission de garder le RENDU** (#22821), offerte à la création d'une publication qui porte une
/// scène : post, réel, story. Une humeur n'en a pas ; une republication garde celle de l'original ; une
/// publication existante la change depuis son propre menu ⋯ (`KeepingPermissionMenuItem`).
nonisolated enum ComposerKeepingPermission {
    static func offers(_ format: ComposerFormat) -> Bool {
        format == .post || format == .reel || format == .story
    }

    static func isOffered(format: ComposerFormat, origin: ComposerOrigin, isServed: Bool = KeepingPermission.isServed) -> Bool {
        switch origin {
        case .edit, .repost: return false
        default: return isServed && offers(format)
        }
    }

    /// Un brouillon d'avant la fermeture du réglage ne donne pas une permission que plus rien n'affiche.
    static func restored(_ saved: Bool, isServed: Bool = KeepingPermission.isServed) -> Bool { saved && isServed }
}
