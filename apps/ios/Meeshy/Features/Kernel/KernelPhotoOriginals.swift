import MeeshyUI

extension KernelIncoming {
    /// Un média de la photothèque retient son original (#22776).
    nonisolated func coming(from asset: RecentMediaAsset) -> KernelIncoming {
        var incoming = self
        incoming.photoAssetId = asset.assetId
        incoming.piece = asset.assetId
        return incoming
    }
}

extension KernelKeepAnnouncing {
    func kept(_ toast: FeedbackToast, originals: [String]) { kept(toast) }
}

extension KernelKeepToasts {
    /// Toucher le toast demande la suppression ; Photos pose alors SA question. Ne pas toucher laisse tout en place.
    func kept(_ toast: FeedbackToast, originals: [String]) {
        FeedbackToastManager.shared.showSuccess(toast, tapAction: {
            Task {
                guard await RecentMediaLibrary.delete(originals) == .failed else { return }
                FeedbackToastManager.shared.showError(RecentMediaLibraryCopy.deleteFailed)
            }
        })
    }
}

extension KernelKeepCopy {
    static func offeringToDelete(_ count: Int, after toast: FeedbackToast) -> FeedbackToast {
        FeedbackToast(message: toast.message, type: .success, actionLabel: deleteOriginals(count), placement: toast.placement)
    }

    static func deleteOriginals(_ count: Int) -> String {
        String(localized: "kernel.keep.deleteOriginals", defaultValue: "Supprimer \(count) originaux de Photos")
    }
}
