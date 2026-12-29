import Foundation
import MeeshySDK

/// **La langue qu'une conversation retient** (#26727) : la dernière langue écrite là, pour chaque compte de l'appareil.
/// Un code de langue par conversation, jamais un texte.
protocol ComposeLanguageMemoryProviding: AnyObject {
    func language(for conversationId: String, account: String) -> String?
    func remember(_ language: String, for conversationId: String, account: String)
}

/// La mémoire de l'appareil : elle survit au redémarrage et part avec la session du compte (`forget(unless:)`).
/// Chaque compte garde ses conversations dans l'ordre où leur langue a été écrite, la plus récente en dernier ;
/// au-delà de `capacity`, la plus ancienne est oubliée la première. Une valeur illisible se lit comme une mémoire vide.
final class ComposeLanguageMemoryStore: ComposeLanguageMemoryProviding {
    static let shared = ComposeLanguageMemoryStore()

    /// Le même plafond que le web (`COMPOSE_LANGUAGE_MEMORY_CAP`) et Android (`MAX_CONVERSATIONS`).
    static let capacity = 1_000
    static let key = "meeshy.compose-language.memory"

    private let defaults: UserDefaults
    private let limit: Int

    nonisolated deinit {}

    init(defaults: UserDefaults = .standard, capacity: Int = ComposeLanguageMemoryStore.capacity) {
        self.defaults = defaults
        self.limit = capacity
    }

    func language(for conversationId: String, account: String) -> String? {
        stored[account]?.last(where: { $0.first == conversationId })?.last
    }

    func remember(_ language: String, for conversationId: String, account: String) {
        let accounts = stored
        let others = (accounts[account] ?? []).filter { $0.first != conversationId }
        let written = Array((others + [[conversationId, language]]).suffix(limit))
        defaults.set(accounts.merging([account: written]) { _, new in new }, forKey: Self.key)
    }

    /// La sortie de session : seul un compte qui garde une session sur l'appareil garde sa mémoire.
    func forget(unless keepsSession: (String) -> Bool) {
        let accounts = stored
        let kept = accounts.filter { keepsSession($0.key) }
        guard kept.count != accounts.count else { return }
        guard !kept.isEmpty else { return defaults.removeObject(forKey: Self.key) }
        defaults.set(kept, forKey: Self.key)
    }

    /// Par compte, des paires `[conversation, langue]`.
    private var stored: [String: [[String]]] {
        let accounts = defaults.dictionary(forKey: Self.key) as? [String: [[String]]] ?? [:]
        return accounts.mapValues { $0.filter { $0.count == 2 } }
    }
}

/// **La langue d'écriture d'UNE conversation** (#26727) : celle sur laquelle sa barre s'ouvre, et ce qu'un envoi lui
/// apprend. Les rangs sont ceux de `ComposeLanguageMemory` (SDK), et de lui seul ; ce type ne dit que ce qui les nourrit.
/// Sans compte (invité) ou sans conversation créée, rien ne se retient et l'interface garde son rang.
struct ConversationWritingLanguage {
    let conversationId: String
    let account: String?
    let memory: ComposeLanguageMemoryProviding
    let interfaceLanguage: String

    init(conversationId: String,
         account: String? = AuthManager.shared.currentUser?.id,
         memory: ComposeLanguageMemoryProviding = ComposeLanguageMemoryStore.shared,
         interfaceLanguage: String = DefaultComposerLanguage.resolve()) {
        self.conversationId = conversationId
        self.account = account
        self.memory = memory
        self.interfaceLanguage = interfaceLanguage
    }

    /// La langue sur laquelle la barre s'ouvre : celle du brouillon repris, sinon la dernière écrite ici, sinon
    /// celle de l'interface.
    func opening(draft: String?) -> String {
        ComposeLanguageMemory.resolve(chosen: nil, draft: draft, remembered: remembered,
                                      interfaceLanguage: interfaceLanguage).language
    }

    /// Un message est parti dans `language`. Seul un TEXTE apprend sa langue à la conversation.
    func noteSent(text: String, in language: String) {
        guard let holder else { return }
        let held = remembered
        guard let next = ComposeLanguageMemory.remember(text: text, sent: language, remembered: held),
              next != held else { return }
        memory.remember(next, for: conversationId, account: holder)
    }

    private var holder: String? {
        guard let account, !account.isEmpty, !conversationId.isEmpty else { return nil }
        return account
    }

    private var remembered: String? {
        holder.flatMap { memory.language(for: conversationId, account: $0) }
    }
}
