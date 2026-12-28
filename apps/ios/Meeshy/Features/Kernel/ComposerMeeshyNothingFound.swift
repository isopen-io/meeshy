import MeeshyUI
import SwiftUI

private struct ComposerMeeshyFilesKey: EnvironmentKey {
    static let defaultValue: ComposerRecentFilesModel? = nil
}

extension EnvironmentValues {
    /// Les fichiers de la puce Récents, pour qu'une autre puce sache s'ils répondent ; `nil` quand l'hôte ne les sert pas.
    var composerMeeshyFiles: ComposerRecentFilesModel? {
        get { self[ComposerMeeshyFilesKey.self] }
        set { self[ComposerMeeshyFilesKey.self] = newValue }
    }
}

/// **Une puce de l'espace n'a rien trouvé** (#26246) : la même réponse que sous les puces de fichier. Récents a une
/// réponse : « Chercher partout » y mène ; sinon, « Aucun résultat ». Les fichiers se lisent sur l'appareil, jamais
/// par le réseau.
struct ComposerMeeshyNothingFound: View {
    let filter: MeeshySpaceFilter
    @Environment(\.composerPanelQuery) private var query
    @Environment(\.composerMeeshyFiles) private var files
    @Environment(\.composerPanelTint) private var tint

    /// Dans le panneau, une fois que la page a répondu à CE texte ; hors de lui, la page garde ses états.
    static func concludes(_ query: ComposerPanelQuery?, answered: Bool) -> Bool {
        answered && query?.isSearching == true
    }

    var body: some View {
        if let query {
            if let files {
                Counted(files: files, query: query, filter: filter, tint: tint ?? MeeshyColors.brandPrimary)
            } else {
                ComposerPanelNothingFound(outcome: .nothing, filterName: filter.label,
                                          tint: tint ?? MeeshyColors.brandPrimary, query: query)
            }
        }
    }

    private struct Counted: View {
        @ObservedObject var files: ComposerRecentFilesModel
        let query: ComposerPanelQuery
        let filter: MeeshySpaceFilter
        let tint: Color

        var body: some View {
            ComposerPanelNothingFound(
                outcome: .of(isSearching: true, inFilter: 0, isReading: !files.isLoaded,
                             inTab: ComposerFilesShelf.matching(files.files, words: query.words).count),
                filterName: filter.label, tint: tint, query: query)
                .task { await files.refresh() }
        }
    }
}
