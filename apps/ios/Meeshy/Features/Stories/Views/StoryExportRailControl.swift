import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Enregistrement photothèque du rail

/// L'anneau d'un enregistrement en cours, au rail de story. Il reçoit ses
/// valeurs (la story affichée, le service) et ne lit rien d'autre : le rail ne
/// porte plus que la place où il le monte. Le bouton « Enregistrer » du rail est
/// parti (#25565) : un seul « Enregistrer » par écran, celui du menu « … ».
///
/// `@ObservedObject` — pas une simple lecture de `StoryPhotoSaveService.progress(for:)`
/// dans `body` — est nécessaire pour que le contrôle se redessine quand la
/// progression change ; `@Published` seul ne déclenche rien sans souscription SwiftUI.
struct StoryExportRailControl: View {
    let story: StoryItem?
    @ObservedObject var saveService: StoryPhotoSaveService

    var body: some View {
        // Un export lancé ici, depuis le menu ou depuis « Mes stories » est le
        // MÊME job : il progresse sur chaque surface. Résolution PURE dans
        // `StoryExportRailButtons` (`StoryViewerExportRailTests`).
        let exportSaveProgress = story.flatMap { saveService.progress(for: $0.id) }
        let exportRailButtons = StoryExportRailButtons.resolve(saveProgress: exportSaveProgress)
        // MÊME booléen pour le rendu de l'anneau et pour `.disabled` : sur
        // des `Shape` à couleur explicite, `.disabled` seul ne change
        // strictement rien à l'écran (cf. `StorySaveProgressRing.appearance`).
        let exportIsCancellable = story.map { saveService.isCancellable(storyId: $0.id) } ?? false

        if exportRailButtons.showsSaveProgressRing, let progress = exportSaveProgress {
            // Même job, même source de vérité que la ligne « Mes
            // stories » : un export lancé depuis l'une des deux
            // surfaces progresse sur les deux.
            Button {
                guard let story else { return }
                saveService.cancel(storyId: story.id)
            } label: {
                StorySaveProgressRing(progress: progress, tint: MeeshyColors.indigo400,
                                      diameter: MeeshyControlSize.compact, isCancellable: exportIsCancellable)
            }
            .buttonStyle(.plain)
            // Le tap cesse d'être actif dès que l'écriture photothèque a
            // commencé : `PHPhotoLibrary.performChanges` n'est pas
            // annulable (cf. `StoryPhotoSaveService.isCancellable`). Le
            // rail suit la MÊME règle que la ligne « Mes stories », sinon
            // les deux surfaces divergeraient sur le même job.
            .disabled(!exportIsCancellable)
            // Contrairement à la ligne « Mes stories »
            // (`.accessibilityElement(children: .ignore)`, libellé
            // composé au niveau de la LIGNE), ce bouton n'est enfant
            // d'AUCUN élément fusionné ici : il doit porter lui-même
            // son libellé et sa valeur, sinon VoiceOver n'annoncerait
            // que son contenu visuel brut (un nombre nu).
            .accessibilityLabel(String(localized: "story.mine.save.cancel.a11y",
                                       defaultValue: "Annuler l'enregistrement", bundle: .main))
            .accessibilityValue(Text(String(
                localized: "story.mine.save.progress.a11y",
                defaultValue: "Enregistrement \(StorySaveProgressRing.percent(progress)) %", bundle: .main)))
        }
    }
}
