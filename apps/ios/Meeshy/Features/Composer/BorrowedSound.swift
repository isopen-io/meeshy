import Foundation
import MeeshySDK
import MeeshyUI

/// **Emprunter un son de la bibliothèque** : le poser sur la scène ET le noter
/// dans les sons récents (#23181). Les deux chemins du composer — l'étagère des
/// sons et le son de fond rogné — passent par cette porte.
enum BorrowedSound {
    static func add(_ sound: APISound, trim: ClosedRange<TimeInterval>? = nil, to viewModel: StoryComposerViewModel,
                    recentUsage: any RecentUsageLedgerProviding = RecentUsageLedger.shared) {
        guard viewModel.addBorrowedSound(sound, trim: trim) != nil else { return }
        recentUsage.record(.sound, id: sound.id, thumbnailURL: sound.coverUrl, title: sound.title)
    }
}
