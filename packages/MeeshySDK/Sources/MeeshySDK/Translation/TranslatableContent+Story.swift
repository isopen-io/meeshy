import Foundation

public extension TranslatableContent {
    /// Ce qu'une story dit, lu d'un bloc : ses textes de scène, puis sa légende quand elle en a une à elle. Une langue
    /// n'y est que lorsque TOUS ses textes l'ont, comme au serveur : un texte resté seul en langue d'origine n'est pas
    /// une story traduite. `nil` : la story ne porte aucun mot.
    init?(story: StoryItem) {
        let pieces = StoryTextPiece.all(of: story)
        guard !pieces.isEmpty else { return nil }
        self.init(
            target: .init(kind: .storyText, id: story.id), place: .story(storyId: story.id, commentId: nil), kind: .story,
            text: pieces.map(\.text).joined(separator: "\n"),
            originalLanguage: story.originalLanguage?.nonBlank ?? pieces.lazy.compactMap(\.language).first,
            translations: StoryTextPiece.sharedVersions(of: pieces)
        )
    }
}

private struct StoryTextPiece {
    let text: String
    let language: String?
    let versions: [String: String]

    static func all(of story: StoryItem) -> [StoryTextPiece] {
        let scene = (story.storyEffects?.textObjects ?? []).filter { $0.text.nonBlank != nil }.map {
            StoryTextPiece(text: $0.text, language: $0.sourceLanguage?.nonBlank ?? story.originalLanguage, versions: $0.translations ?? [:])
        }
        guard let caption = story.content?.nonBlank,
              !StoryDerivedContent.isDerivedIndex(content: caption, overlayTexts: scene.map(\.text)) else { return scene }
        let versions = Dictionary((story.translations ?? []).map { ($0.language, $0.content) }, uniquingKeysWith: { _, latest in latest })
        return scene + [StoryTextPiece(text: caption, language: story.originalLanguage, versions: versions)]
    }

    static func sharedVersions(of pieces: [StoryTextPiece]) -> [String: String] {
        let languages = Dictionary(
            pieces.flatMap(\.versions.keys).sorted().map { (MeeshyUser.normalizeLanguageForDedup($0), $0) }, uniquingKeysWith: { first, _ in first }
        )
        return languages.values.reduce(into: [:]) { versions, language in
            let texts = pieces.compactMap { $0.text(in: language) }
            if texts.count == pieces.count { versions[language] = texts.joined(separator: "\n") }
        }
    }

    private func text(in language: String) -> String? {
        let version = versions.keys.sorted().first { MeeshyUser.isSameLanguage($0, language) && versions[$0]?.nonBlank != nil }
        if let version { return versions[version] }
        return self.language.map { MeeshyUser.isSameLanguage($0, language) } == true ? text : nil
    }
}

private extension String {
    var nonBlank: String? { trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? nil : self }
}
