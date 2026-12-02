import SwiftUI
import UIKit
import MeeshySDK
import MeeshyUI

/// **Le lien d'un post** — « Copier le lien » du menu « … » frappe le lien
/// suivi ; « Envoyer » ouvre la vue d'envoi Meeshy (#21306), d'où « Partager »
/// mène hors de Meeshy. Extrait de `PostDetailView.swift` (#10956).
extension PostDetailView {

    /// Calls `POST /posts/:id/share?generateLink=true`, then copies the short
    /// URL. If the mint fails (offline, rate-limit, gateway error) the raw post
    /// URL is copied instead — only the attribution analytics are skipped.
    func mintShareLink() async {
        guard let post = viewModel.post else { return }
        let trackingShortUrl = try? await PostService.shared.share(postId: post.id, platform: "copy", generateLink: true).shortUrl
        let resolvedString = trackingShortUrl ?? "\(ShareableLink.webBaseURL)/feeds/post/\(post.id)"
        await MainActor.run {
            UIPasteboard.general.string = resolvedString
            HapticFeedback.success()
            FeedbackToastManager.shared.show(
                String(localized: "feed.post.detail.copy_link.success", defaultValue: "Lien copié", bundle: .main)
            )
        }
    }
}

/// « Copier le lien » et « Envoyer » du menu « … ».
struct PostDetailLinkMenuItems: View {
    let post: FeedPost?
    @Binding var sent: SharedContentWrapper?
    let copyLink: @MainActor () async -> Void

    var body: some View {
        Button {
            Task { await copyLink() }
        } label: {
            Label(String(localized: "feed.post.detail.copy_link", defaultValue: "Copier le lien", bundle: .main), systemImage: "link")
        }
        Button {
            guard let post else { return }
            HapticFeedback.light()
            sent = SharedContentWrapper(subject: .publication(post))
        } label: {
            Label(String(localized: "feed.post.send", defaultValue: "Envoyer", bundle: .main), systemImage: "paperplane")
        }
    }
}
