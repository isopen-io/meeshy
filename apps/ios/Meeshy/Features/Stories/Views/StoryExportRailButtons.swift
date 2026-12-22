import Foundation

// MARK: - Export Rail Ring

/// Résolution PURE de ce que le rail montre d'un enregistrement — testée sans
/// instancier de vue.
///
/// **Le rail ne porte plus de bouton « Enregistrer »** (#25565, règle 3 de
/// #21517) : la même clé « Enregistrer » y rangeait la story dans la
/// photothèque, quand l'entrée du menu « … » la rend habillée (prélude,
/// générique) puis ouvre la feuille du système. Deux effets sous un même mot :
/// le seul « Enregistrer » de l'écran est celui du menu. « Mes stories » garde
/// l'enregistrement en photothèque, et son anneau.
///
/// **L'anneau, lui, se montre sur TOUTE story en cours d'export** (#13871) :
/// le menu « … » enregistre ou image la story, et sans anneau le lecteur ne
/// voyait ni la progression ni le moyen d'annuler. Il apparaît parce que le
/// lecteur vient d'agir, jamais de lui-même en cours de lecture.
nonisolated struct StoryExportRailButtons: Equatable {
    let showsSaveProgressRing: Bool

    static func resolve(saveProgress: Double?) -> StoryExportRailButtons {
        StoryExportRailButtons(showsSaveProgressRing: saveProgress != nil)
    }
}
