import SwiftUI
import MeeshySDK

/// **« Sauvegarder », puis « Imager »** (#13871) : le couple que le menu ⋯ d'un
/// post pose, dans cet ordre, sur la carte du fil et dans le détail — l'ordre du
/// lecteur de réels. L'hôte garde sa règle de libellé (média ou favori, #9681 ;
/// l'état du favori dit par le nom, #4266) et la passe en titre et en glyphe ;
/// l'ordre et l'entrée « Imager » ne se réécrivent plus d'un hôte à l'autre.
struct PostSaveMenuItems: View {
    let title: String
    let systemImage: String
    let save: () -> Void
    let imager: (() -> Void)?
    var keepInKernel: (() -> Void)? = nil

    var body: some View {
        Button(action: save) {
            Label(title, systemImage: systemImage)
        }
        KernelKeepMenuButton(action: keepInKernel)
        ImagerMenuButton(action: imager)
    }
}

extension PostSaveMenuItems {
    /// Le détail d'un post : « Imager » et « Ajouter au Kernel » (G4) se
    /// déduisent de la publication et du portillon de l'hôte.
    init(title: String, systemImage: String, save: @escaping () -> Void, post: FeedPost?, coordinator: MediaSaveCoordinator) {
        self.init(title: title, systemImage: systemImage, save: save,
                  imager: post.flatMap { PostSaveAction.imagerAction(for: $0, coordinator: coordinator) },
                  keepInKernel: post.flatMap { PostSaveAction.keepInKernelAction(for: $0, coordinator: coordinator) })
    }
}
