import Foundation

/// Identifiable wrapper so the fullScreenCover receives the userId directly in
/// its content closure, avoiding the SwiftUI race where isPresented flips true
/// before the sibling @State (userId) has propagated through the view graph.
///
/// `initialAction` (Phase F) carries an optional one-shot side-effect for the
/// presented `StoryViewerView`: when set, the viewer auto-opens either the
/// comments overlay or the viewers/reactions sheet on first appear. Defaults
/// to `nil` so every existing call site (tray taps, deep link, notification
/// reaction tap) preserves the legacy "open viewer normally" behaviour.
struct StoryViewerRequest: Identifiable, Equatable {
    let id: String
    var initialAction: StoryViewerInitialAction? = nil
    /// Quand `true`, le viewer s'ouvre sur la première story non vue du groupe
    /// (entrées « toucher le profil / l'avatar / le tray »). Les deep links /
    /// notifications ciblant un contenu précis gardent `false`.
    var startAtFirstUnviewed: Bool = false
    /// `true` pour les entrées « personne précise » (profil, bulle, avatar
    /// de post, ma story) : le viewer ne montre que le groupe de cet
    /// utilisateur. Les contextes « flux » (tray, liste) gardent `false`.
    var singleGroup: Bool = false
    /// R4 inc.2 — id exact du post story quand le producteur le connaît
    /// (notification, deep link). Permet au container un fetch unitaire
    /// léger si le tray ignore le groupe. `nil` = comportement historique.
    var postId: String? = nil
    /// Commentaire ciblé par une notification (story_new_comment,
    /// story_thread_reply…) : l'overlay commentaires scrolle dessus au lieu
    /// du dernier commentaire. `nil` = comportement historique.
    var targetCommentId: String? = nil
    /// Parent du commentaire ciblé (réponse en thread) — repli de scroll
    /// quand la réponse elle-même n'est pas (encore) dans la liste.
    var targetParentCommentId: String? = nil
    /// Slide d'entrée quand le point d'appel la connaît (citation d'une
    /// réponse à une story). Ignorée si `postId` la résout, ou si
    /// `startAtFirstUnviewed` l'emporte.
    var initialStoryIndex: Int = 0
}
