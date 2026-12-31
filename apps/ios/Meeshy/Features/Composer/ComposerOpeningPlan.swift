import Foundation

/// **Ce que le composer fait en s'ouvrant, réglable** (#17269, retour porteur) :
/// « armer la caméra à l'ouverture du composeur pendant
/// l'ouverture des images à sélectionner […] Ces deux fonctions doivent être
/// paramétrables […] par défaut True et True ».
///
/// Les deux se règlent dans Réglages › Médias, « À l'ouverture du composer » ;
/// ce type est la seule lecture que le composer en fait.
nonisolated struct ComposerOpeningPreferences: Equatable, Sendable {
    static let armsCameraKey = "composer.opening.armsCamera"
    static let opensLibraryKey = "composer.opening.opensLibrary"

    var armsCamera: Bool
    var opensLibrary: Bool

    static let standard = ComposerOpeningPreferences(armsCamera: true, opensLibrary: true)

    static func stored(in defaults: UserDefaults = .standard) -> ComposerOpeningPreferences {
        ComposerOpeningPreferences(
            armsCamera: defaults.object(forKey: armsCameraKey) as? Bool ?? standard.armsCamera,
            opensLibrary: defaults.object(forKey: opensLibraryKey) as? Bool ?? standard.opensLibrary)
    }
}

/// **Ce qu'un toucher a déjà demandé au composer** (#26958). Un geste explicite
/// passe devant les réglages d'ouverture, qui ne gouvernent que `.automatic`.
nonisolated enum ComposerOpeningGoal: String, Equatable, Sendable, Identifiable {
    /// La porte n'a rien précisé : les réglages d'ouverture décident.
    case automatic
    /// « Partager quelque chose » : le texte du post, clavier levé.
    case text
    /// L'icône d'image : la photothèque.
    case library
    /// L'icône de caméra : la caméra armée.
    case camera
    /// Un brouillon repris : la composition telle qu'elle était, rien devant.
    case draft

    var id: String { rawValue }
}

/// **L'ouverture d'un composer vierge : la caméra armée derrière, la photothèque
/// devant** (#17269, dépliée en entier depuis #18709). On ne touche plus la scène pour armer : la
/// caméra l'est déjà, et l'appui long sur la scène filme.
nonisolated struct ComposerOpeningPlan: Equatable, Sendable {
    /// **Quelle photothèque s'ouvre** : celle du composer (`ComposerOpeningLibrarySheet`,
    /// qui se retire quand le doigt tient pour filmer) dès iOS 17, le sélecteur des portails
    /// avant. Les deux se montrent dépliées en entier depuis #18709 ; le nom du cas garde
    /// la valeur de #17269.
    nonisolated enum Library: Equatable, Sendable {
        case halfHeight
        case fullScreen
    }

    let armsCamera: Bool
    let library: Library?

    static let nothing = ComposerOpeningPlan(armsCamera: false, library: nil)

    /// La caméra s'arme sur une composition vierge, ouverte pour CRÉER, dans un
    /// format qui a un viseur et une scène qui en sert un. La photothèque suit la
    /// loi d'ouverture de `ComposerScenePicking`. Chacune se coupe dans Réglages.
    static func resolve(origin: ComposerOrigin,
                        armsCameraOnOpen: Bool = false,
                        goal: ComposerOpeningGoal = .automatic,
                        compositionIsEmpty: Bool,
                        format: ComposerFormat,
                        sceneServesCapture: Bool,
                        preferences: ComposerOpeningPreferences,
                        systemMajorVersion: Int = ProcessInfo.processInfo.operatingSystemVersion.majorVersion)
    -> ComposerOpeningPlan {
        let filme = sceneServesCapture && ComposerSceneCamera.initialMode(for: format) != nil
        // #23013 — une carte posée par « Composer » : le geste demande la caméra pour le fond.
        if armsCameraOnOpen { return filme ? ComposerOpeningPlan(armsCamera: true, library: nil) : .nothing }
        let presentation: Library = systemMajorVersion >= 17 ? .halfHeight : .fullScreen
        switch goal {
        case .text, .draft: return .nothing
        case .library: return ComposerOpeningPlan(armsCamera: false, library: presentation)
        case .camera: return filme ? ComposerOpeningPlan(armsCamera: true, library: nil) : .nothing
        case .automatic: break
        }
        guard ComposerScenePicking.opensOnPicker(origin: origin, compositionIsEmpty: compositionIsEmpty) else {
            return .nothing
        }
        return ComposerOpeningPlan(armsCamera: preferences.armsCamera && filme,
                                   library: preferences.opensLibrary ? presentation : nil)
    }

    /// **Ce que fait un choix dans la photothèque** (#17269, #18710).
    nonisolated enum LibraryPick: Equatable, Sendable {
        /// Les médias fondent la scène ; la caméra s'arrête si `disarms`.
        case foundsScenes(disarms: Bool)
        /// Les médias se posent PAR-DESSUS — la prise ou le viseur vivant —, en objets de premier
        /// plan, caméra armée : ce que prendra le viseur passera dessous.
        case overlay
    }

    /// **Choisir dans la photothèque d'ouverture rend la scène** : la caméra armée à l'ouverture
    /// se retire, sans quoi elle couvrirait les scènes fondées. Elle reste si l'auteur filme ou a
    /// des segments en attente : rien ne part en silence.
    /// **La Galerie de la caméra pose PAR-DESSUS** (#18710) : en retouche, les
    /// images choisies se posent sur la prise, qu'elles ne remplacent plus ; au viseur, UNE image
    /// devient le fond, PLUSIEURS se posent sur le viseur vivant.
    static func libraryPick(count: Int, fromViewfinder: Bool, openingPick: Bool,
                            stage: ComposerSceneCameraStage, pendingSegments: Int, editing: Bool) -> LibraryPick {
        if fromViewfinder && (editing || (stage == .armed && count >= 2)) { return .overlay }
        return .foundsScenes(disarms: openingPick && !editing && stage == .armed && pendingSegments == 0)
    }
}
