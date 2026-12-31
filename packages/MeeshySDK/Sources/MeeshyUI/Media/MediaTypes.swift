import SwiftUI
import MeeshySDK

// MARK: - Media Player Context

public enum MediaPlayerContext: Equatable {
    case messageBubble
    case composerAttachment
    case feedPost
    case storyOverlay
    case fullscreen

    public var isCompact: Bool { self == .messageBubble }
    public var isEditable: Bool { self == .composerAttachment }
    public var showsSocialActions: Bool { self == .feedPost }
    public var isImmersive: Bool { self == .storyOverlay || self == .fullscreen }
    public var showsDeleteButton: Bool { self == .composerAttachment }
    public var cornerRadius: CGFloat {
        switch self {
        case .messageBubble: return 14
        case .composerAttachment: return 12
        case .feedPost: return 18
        case .storyOverlay: return 0
        case .fullscreen: return 0
        }
    }
}

// MARK: - Composer Mode

public enum ComposerMode: Equatable {
    case message
    case post
    case status
    case story
    case comment
    case caption

    /// Dans la langue de l'interface (#14879) : le texte d'invite est le
    /// premier mot que lit l'utilisateur dans la barre de saisie.
    public var placeholder: String {
        switch self {
        case .message: return String(localized: "composer.placeholder.message", defaultValue: "Message…", bundle: .module)
        case .post: return String(localized: "composer.placeholder.post", defaultValue: "Quoi de neuf ?", bundle: .module)
        case .status: return String(localized: "composer.placeholder.status", defaultValue: "Votre statut…", bundle: .module)
        case .story: return String(localized: "composer.placeholder.story", defaultValue: "Répondre…", bundle: .module)
        case .comment: return String(localized: "composer.placeholder.comment", defaultValue: "Commenter…", bundle: .module)
        case .caption: return String(localized: "composer.placeholder.caption", defaultValue: "Ajouter une légende…", bundle: .module)
        }
    }

    public var maxLength: Int? {
        switch self {
        case .message: return nil
        case .post: return 5000
        case .status: return 500
        case .story: return 1000
        case .comment: return 2000
        case .caption: return 500
        }
    }

    public var showVoice: Bool {
        switch self {
        case .message, .story: return true
        default: return false
        }
    }

    public var showAttachment: Bool {
        switch self {
        case .message, .post: return true
        default: return false
        }
    }

    public var showLanguageSelector: Bool {
        switch self {
        case .message, .comment: return true
        default: return false
        }
    }

    public var showEphemeral: Bool {
        switch self {
        case .message: return true
        default: return false
        }
    }

    /// La vue unique protège un MESSAGE adressé : un commentaire, une légende
    /// ou un post public n'ont personne à qui la brûler (#8431).
    public var showViewOnce: Bool {
        switch self {
        case .message: return true
        default: return false
        }
    }

    public var showEffectsSheet: Bool {
        switch self {
        case .message: return true
        default: return false
        }
    }

    /// Le geste de taille du texte sur Envoyer (#23152) : un message, et un
    /// commentaire, qui le lit à demi-écart (#24745).
    public var scalesText: Bool {
        switch self {
        case .message, .comment: return true
        default: return false
        }
    }

    public var showPermanentEffects: Bool {
        switch self {
        case .comment: return true
        default: return false
        }
    }
}

// MARK: - Attachment Status Body

/// `nonisolated` : un simple corps de requête. `MeeshyUI` isole tout sur le
/// main actor par défaut (SE-0466), ce qui interdirait au dispatcher d'outbox —
/// qui tourne hors du main actor — de reconstruire ce corps pour rejouer un
/// rapport différé.
public nonisolated struct AttachmentStatusBody: Encodable, Sendable {
    public let action: String
    public let playPositionMs: Int
    public let durationMs: Int
    public let complete: Bool
    public var wasZoomed: Bool?

    /// Écoutes RÉELLEMENT continues depuis le dernier rapport, dans l'ordre où
    /// elles ont eu lieu, chacune avec ce qui y a mis fin.
    ///
    /// `playPositionMs` ne dit que le point d'arrêt : celui qui saute au
    /// générique y est indistinguable de celui qui a tout écouté.
    public var stretches: [PlaybackStretch]?

    /// Version linguistique consommée — piste traduite, sous-titres,
    /// transcription affichée. Omise quand le lecteur ne peut pas la déterminer :
    /// mieux vaut ne rien déclarer qu'inventer une langue.
    public var language: String?

    public init(action: String, playPositionMs: Int, durationMs: Int,
                complete: Bool, wasZoomed: Bool? = nil,
                stretches: [PlaybackStretch]? = nil, language: String? = nil) {
        self.action = action
        self.playPositionMs = playPositionMs
        self.durationMs = durationMs
        self.complete = complete
        self.wasZoomed = wasZoomed
        // Un tableau vide n'apprend rien au serveur et ferait voyager une clé
        // pour rien : on ne transmet que ce qui a été observé.
        self.stretches = (stretches?.isEmpty ?? true) ? nil : stretches
        self.language = language
    }
}

// MARK: - Playback Speed

/// Une vitesse de lecture. Une VALEUR libre (#25948) : le geste règle par pas de
/// 0,1 ; `allCases` garde les paliers que la puce parcourt au toucher.
public nonisolated struct PlaybackSpeed: RawRepresentable, Hashable, Sendable {
    public let rawValue: Double

    public init(rawValue: Double) { self.rawValue = rawValue }

    public static let x0_8 = PlaybackSpeed(rawValue: 0.8)
    public static let x0_9 = PlaybackSpeed(rawValue: 0.9)
    public static let x1_0 = PlaybackSpeed(rawValue: 1.0)
    public static let x1_25 = PlaybackSpeed(rawValue: 1.25)
    public static let x1_5 = PlaybackSpeed(rawValue: 1.5)
    public static let x1_75 = PlaybackSpeed(rawValue: 1.75)
    public static let x2_0 = PlaybackSpeed(rawValue: 2.0)
    public static let x2_25 = PlaybackSpeed(rawValue: 2.25)

    public static let allCases: [PlaybackSpeed] = [.x0_8, .x0_9, .x1_0, .x1_25, .x1_5, .x1_75, .x2_0, .x2_25]

    /// « 1× », « 1.3× », « 1.25× » : au plus deux décimales, sans zéro inutile.
    public var label: String {
        let hundredths = Int((rawValue * 100).rounded())
        let whole = hundredths / 100
        let rest = hundredths % 100
        if rest == 0 { return "\(whole)\u{00D7}" }
        if rest % 10 == 0 { return "\(whole).\(rest / 10)\u{00D7}" }
        return "\(whole).\(rest < 10 ? "0" : "")\(rest)\u{00D7}"
    }

    /// Le palier suivant ; entre deux paliers, le premier au-dessus.
    public func next() -> PlaybackSpeed {
        Self.allCases.first { $0.rawValue > rawValue } ?? .x0_8
    }
}

// MARK: - Transcription Display Segment

public struct TranscriptionDisplaySegment: Identifiable {
    public let id = UUID()
    public nonisolated let text: String
    public nonisolated let startTime: Double
    public nonisolated let endTime: Double
    public nonisolated let speakerId: String?
    public nonisolated let speakerColor: String

    public nonisolated init(text: String, startTime: Double, endTime: Double, speakerId: String?, speakerColor: String) {
        self.text = text; self.startTime = startTime; self.endTime = endTime
        self.speakerId = speakerId; self.speakerColor = speakerColor
    }

    /// Le même segment, texte remplacé — timings, locuteur et couleur
    /// conservés. Sert au repli d'une transcription longue (#26780) : le segment
    /// coupé garde son ancre temporelle pour rester surlignable et seekable.
    /// L'`id` est neuf par construction (`UUID()`), ce qui est correct : c'est
    /// un AUTRE segment affiché, pas une mutation du premier.
    public nonisolated func replacingText(_ text: String) -> TranscriptionDisplaySegment {
        TranscriptionDisplaySegment(text: text, startTime: startTime, endTime: endTime,
                                    speakerId: speakerId, speakerColor: speakerColor)
    }

    public nonisolated static let speakerPalette = ["08D9D6", "FF6B6B", "9B59B6", "F8B500", "2ECC71", "E91E63", "3498DB", "FF7F50"]

    public nonisolated static func from(_ segment: MessageTranscriptionSegment, speakerIndex: Int = 0) -> TranscriptionDisplaySegment {
        TranscriptionDisplaySegment(
            text: segment.text,
            startTime: segment.startTime ?? 0,
            endTime: segment.endTime ?? 0,
            speakerId: segment.speakerId,
            speakerColor: speakerPalette[speakerIndex % speakerPalette.count]
        )
    }

    public nonisolated static func buildFrom(_ transcription: MessageTranscription) -> [TranscriptionDisplaySegment] {
        buildFrom(segments: transcription.segments)
    }

    public nonisolated static func buildFrom(segments: [MessageTranscriptionSegment]) -> [TranscriptionDisplaySegment] {
        var speakerMap: [String: Int] = [:]
        var nextIndex = 0
        return segments
            .filter { !$0.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty }
            .map { seg in
            let sid = seg.speakerId ?? "default"
            if speakerMap[sid] == nil {
                speakerMap[sid] = nextIndex
                nextIndex += 1
            }
            return TranscriptionDisplaySegment.from(seg, speakerIndex: speakerMap[sid] ?? 0)
        }
    }
}

// MARK: - Document Media Type

public enum DocumentMediaType {
    case pdf, pptx, spreadsheet, code(CodeLanguage), generic

    public var icon: String {
        switch self {
        case .pdf: return "doc.richtext"
        case .pptx: return "rectangle.on.rectangle.angled"
        case .spreadsheet: return "tablecells"
        case .code: return "chevron.left.forwardslash.chevron.right"
        case .generic: return "doc.fill"
        }
    }

    public var label: String {
        switch self {
        case .pdf: return "PDF"
        case .pptx: return "Pr\u{00E9}sentation"
        case .spreadsheet: return "Tableur"
        case .code(let lang): return lang.displayName
        case .generic: return "Document"
        }
    }

    public var color: String {
        switch self {
        case .pdf: return "EF4444"
        case .pptx: return "F59E0B"
        case .spreadsheet: return "22C55E"
        case .code(let lang): return lang.color
        case .generic: return "3B82F6"
        }
    }

    public var isCode: Bool {
        if case .code = self { return true }
        return false
    }

    public static func detect(from attachment: MeeshyMessageAttachment) -> DocumentMediaType {
        let mime = attachment.mimeType.lowercased()
        let name = attachment.originalName.lowercased()
        if mime.contains("pdf") || name.hasSuffix(".pdf") { return .pdf }
        if mime.contains("presentation") || mime.contains("pptx") ||
            name.hasSuffix(".pptx") || name.hasSuffix(".ppt") { return .pptx }
        if mime.contains("spreadsheet") || mime.contains("excel") || mime.contains("csv") ||
            name.hasSuffix(".xlsx") || name.hasSuffix(".xls") || name.hasSuffix(".csv") { return .spreadsheet }
        if let lang = CodeLanguage.detect(fileName: name, mimeType: mime) { return .code(lang) }
        return .generic
    }
}

// MARK: - Code Language Detection

public enum CodeLanguage: String, CaseIterable, Sendable {
    case python, javascript, typescript, swift, c, cpp, java, go, rust
    case ruby, php, shell, css, html, json, yaml, xml, sql
    case markdown, kotlin, scala, dart, lua, perl, r, objectiveC
    case dockerfile, makefile, toml, ini, graphql, protobuf

    public var displayName: String {
        switch self {
        case .python: return "Python"
        case .javascript: return "JavaScript"
        case .typescript: return "TypeScript"
        case .swift: return "Swift"
        case .c: return "C"
        case .cpp: return "C++"
        case .java: return "Java"
        case .go: return "Go"
        case .rust: return "Rust"
        case .ruby: return "Ruby"
        case .php: return "PHP"
        case .shell: return "Shell"
        case .css: return "CSS"
        case .html: return "HTML"
        case .json: return "JSON"
        case .yaml: return "YAML"
        case .xml: return "XML"
        case .sql: return "SQL"
        case .markdown: return "Markdown"
        case .kotlin: return "Kotlin"
        case .scala: return "Scala"
        case .dart: return "Dart"
        case .lua: return "Lua"
        case .perl: return "Perl"
        case .r: return "R"
        case .objectiveC: return "Obj-C"
        case .dockerfile: return "Dockerfile"
        case .makefile: return "Makefile"
        case .toml: return "TOML"
        case .ini: return "INI"
        case .graphql: return "GraphQL"
        case .protobuf: return "Protobuf"
        }
    }

    public var color: String {
        switch self {
        case .python: return "3776AB"
        case .javascript: return "F7DF1E"
        case .typescript: return "3178C6"
        case .swift: return "F05138"
        case .c: return "555555"
        case .cpp: return "00599C"
        case .java: return "ED8B00"
        case .go: return "00ADD8"
        case .rust: return "DEA584"
        case .ruby: return "CC342D"
        case .php: return "777BB4"
        case .shell: return "4EAA25"
        case .css: return "1572B6"
        case .html: return "E34F26"
        case .json: return "292929"
        case .yaml: return "CB171E"
        case .xml: return "0060AC"
        case .sql: return "E38C00"
        case .markdown: return "083FA1"
        case .kotlin: return "7F52FF"
        case .scala: return "DC322F"
        case .dart: return "0175C2"
        case .lua: return "000080"
        case .perl: return "39457E"
        case .r: return "276DC3"
        case .objectiveC: return "438EFF"
        case .dockerfile: return "2496ED"
        case .makefile: return "427819"
        case .toml: return "9C4121"
        case .ini: return "6D8086"
        case .graphql: return "E10098"
        case .protobuf: return "4285F4"
        }
    }

    private static let extensionMap: [String: CodeLanguage] = {
        var map: [String: CodeLanguage] = [:]
        let pairs: [(CodeLanguage, [String])] = [
            (.python, ["py", "pyw", "pyi"]),
            (.javascript, ["js", "mjs", "cjs", "jsx"]),
            (.typescript, ["ts", "tsx", "mts", "cts"]),
            (.swift, ["swift"]),
            (.c, ["c", "h"]),
            (.cpp, ["cpp", "cc", "cxx", "hpp", "hxx", "hh"]),
            (.java, ["java"]),
            (.go, ["go"]),
            (.rust, ["rs"]),
            (.ruby, ["rb", "gemspec"]),
            (.php, ["php"]),
            (.shell, ["sh", "bash", "zsh", "fish", "ksh"]),
            (.css, ["css", "scss", "sass", "less"]),
            (.html, ["html", "htm", "xhtml"]),
            (.json, ["json", "jsonc", "json5"]),
            (.yaml, ["yaml", "yml"]),
            (.xml, ["xml", "xsl", "xsd", "svg", "plist"]),
            (.sql, ["sql"]),
            (.markdown, ["md", "mdx", "markdown"]),
            (.kotlin, ["kt", "kts"]),
            (.scala, ["scala", "sc"]),
            (.dart, ["dart"]),
            (.lua, ["lua"]),
            (.perl, ["pl", "pm"]),
            (.r, ["r", "rmd"]),
            (.objectiveC, ["m", "mm"]),
            (.toml, ["toml"]),
            (.ini, ["ini", "cfg", "conf"]),
            (.graphql, ["graphql", "gql"]),
            (.protobuf, ["proto"]),
        ]
        for (lang, exts) in pairs {
            for ext in exts { map[ext] = lang }
        }
        return map
    }()

    private static let mimeMap: [String: CodeLanguage] = [
        "text/x-python": .python,
        "application/javascript": .javascript, "text/javascript": .javascript,
        "application/typescript": .typescript, "text/typescript": .typescript,
        "text/x-swift": .swift,
        "text/x-c": .c, "text/x-csrc": .c,
        "text/x-c++": .cpp, "text/x-c++src": .cpp,
        "text/x-java": .java, "text/x-java-source": .java,
        "text/x-go": .go,
        "text/x-rustsrc": .rust,
        "text/x-ruby": .ruby, "application/x-ruby": .ruby,
        "application/x-php": .php, "text/x-php": .php,
        "application/x-sh": .shell, "text/x-shellscript": .shell,
        "text/css": .css,
        "text/html": .html,
        "application/json": .json,
        "text/yaml": .yaml, "application/x-yaml": .yaml,
        "text/xml": .xml, "application/xml": .xml,
        "application/sql": .sql,
        "text/markdown": .markdown,
    ]

    private static let fileNameMap: [String: CodeLanguage] = [
        "dockerfile": .dockerfile,
        "makefile": .makefile,
        "gnumakefile": .makefile,
        "rakefile": .ruby,
        "gemfile": .ruby,
        "podfile": .ruby,
        ".bashrc": .shell, ".zshrc": .shell, ".bash_profile": .shell,
        ".gitignore": .ini,
        ".env": .ini,
        ".editorconfig": .ini,
    ]

    public static func detect(fileName: String, mimeType: String) -> CodeLanguage? {
        let lower = fileName.lowercased()

        if let lang = fileNameMap[lower] { return lang }

        let baseName = (lower as NSString).lastPathComponent
        if let lang = fileNameMap[baseName] { return lang }

        if let dotIdx = lower.lastIndex(of: ".") {
            let ext = String(lower[lower.index(after: dotIdx)...])
            if let lang = extensionMap[ext] { return lang }
        }

        if let lang = mimeMap[mimeType.lowercased()] { return lang }

        if mimeType.hasPrefix("text/x-") || mimeType.hasPrefix("application/x-") {
            return nil
        }

        return nil
    }
}

