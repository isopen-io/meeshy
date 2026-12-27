import Foundation

public extension FeedComment {
    /// Ce commentaire, tel que sa rangée le montre : `translation` à `nil` rend l'original (#26315).
    func showing(_ translation: String?) -> FeedComment {
        var copy = self
        copy.translatedContent = translation
        return copy
    }
}
