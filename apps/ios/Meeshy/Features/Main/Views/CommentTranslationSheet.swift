import SwiftUI
import MeeshySDK
import MeeshyUI

/// **The translation sheet of a comment** (#24936) — the translate icon of a
/// comment row opens the sheet of the messages (`MessageLanguageDetailView`),
/// never a sheet of its own: a served language switches the row, a missing one
/// is asked for and lands through `comment:translation-updated`.
struct CommentTranslationSheet: View {
    let comment: FeedComment
    let readerLanguages: [String]
    let onSelect: (String?) -> Void
    let onRequest: (String) -> Void

    @Environment(\.dismiss) private var dismiss
    /// Languages asked from this sheet and not arrived yet. A failed request
    /// is retried by reopening the sheet.
    @State private var requested: Set<String> = []

    private var translations: [MessageTranslation] {
        CommentTranslationChoice.translations(of: comment, readerLanguages: readerLanguages)
    }

    var body: some View {
        let translations = self.translations
        NavigationStack {
            ScrollView(showsIndicators: false) {
                MessageLanguageDetailView(
                    message: carrier,
                    textTranslations: translations,
                    onSelectTranslation: { onSelect($0?.targetLanguage) },
                    translatingTextLanguages: requested,
                    onRequestTextTranslation: { target, _ in ask(target) },
                    fetchesMessageTranslations: false
                )
                .padding(MeeshySpacing.lg)
            }
            .navigationTitle(String(localized: "feed.post.translation.title", defaultValue: "Langues", bundle: .main))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .topBarTrailing) {
                    Button(String(localized: "common.close", defaultValue: "Fermer", bundle: .main)) { dismiss() }
                }
            }
        }
        .presentationDetents([.medium, .large])
        .presentationDragIndicator(.visible)
        .adaptiveOnChange(of: translations.map(\.targetLanguage)) { _, arrived in
            requested.subtract(arrived.map { $0.lowercased() })
        }
    }

    /// The comment, in the shape the shared sheet reads.
    private var carrier: Message {
        Message(id: comment.id, conversationId: "", content: comment.content,
                originalLanguage: comment.originalLanguage ?? "", createdAt: comment.timestamp,
                senderName: comment.author, senderColor: comment.authorColor,
                senderAvatarURL: comment.authorAvatarURL, senderUserId: comment.authorId)
    }

    private func ask(_ target: String) {
        let language = target.lowercased()
        guard !requested.contains(language) else { return }
        requested.insert(language)
        onRequest(language)
    }
}
