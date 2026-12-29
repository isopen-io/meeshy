import Foundation
import os

/// La base du compte, vue par le rattrapage qu'un push déclenche (#26651) : d'où il repart, et où sa page se grave.
/// L'app, qui possède la base, la remet au moteur ; sans elle un push relit la fenêtre récente.
public struct ThreadSweepStore: Sendable {
    public typealias Cursor = @Sendable @concurrent (_ conversationId: String) async -> Date?
    public typealias Engraver = @Sendable @concurrent (_ page: [APIMessage], _ conversationId: String, _ cursor: Date) async -> Bool

    /// La base détient-elle un message servi postérieur à cet instant, dans n'importe quel fil ?
    public typealias HoldsMessages = @Sendable @concurrent (_ after: Date) async -> Bool

    let cursor: Cursor
    let engrave: Engraver
    let holdsMessages: HoldsMessages

    public init(cursor: @escaping Cursor, engrave: @escaping Engraver, holdsMessages: @escaping HoldsMessages = { _ in true }) {
        self.cursor = cursor
        self.engrave = engrave
        self.holdsMessages = holdsMessages
    }

    /// Le point de départ est la fin du fil détenu SANS TROU (`ConversationContiguity`), jamais le plus récent message
    /// entré seul : ce qui manquait avant lui revient dans la même page. La page se grave avant que le filigrane
    /// n'avance.
    public init(persistence: @escaping @Sendable @concurrent () async -> MessagePersistenceActor?) {
        self.init(
            cursor: { conversationId in
                guard let store = await persistence(),
                      let base = try? await ConversationContiguity.base(of: conversationId, on: store) else { return nil }
                return ConversationContiguity.catchUpCursor(
                    watermark: base.watermark, oldestHeld: base.oldestHeld, newestHeld: base.newestHeld)
            },
            engrave: { page, conversationId, cursor in
                guard let store = await persistence() else { return false }
                let prism = await MessagePersistenceActor.readerPrism(in: conversationId)
                do {
                    try await store.upsertFromAPIMessages(page, preferredLanguages: prism)
                    let watermark = try await ConversationContiguity.base(of: conversationId, on: store).watermark
                    let extent = ConversationContiguity.extent(
                        ofSweepFrom: cursor, fetched: page.map(\.createdAt), watermark: watermark)
                    if let extent { try await ConversationContiguity.extend(conversationId, to: extent, on: store) }
                    return true
                } catch {
                    Logger.messages.error("Swept page not engraved: \(error.localizedDescription, privacy: .public)")
                    return false
                }
            },
            holdsMessages: { instant in
                guard let store = await persistence() else { return true }
                return (try? await ConversationContiguity.holdsMessages(after: instant, on: store)) ?? true
            }
        )
    }
}

/// **Un push annonce UN message : il se lit `after` la fin du fil détenu, pas dans une fenêtre de trente (#26651).**
///
/// La page ne vaut que si elle contient le message annoncé. Une réaction ou une édition vise un message plus ancien
/// que le curseur, un retard de plus d'une page ne remonte pas jusqu'au présent, une passerelle peut ignorer `after` :
/// dans tous ces cas la fenêtre récente se relit comme avant.
struct ThreadSweep: Sendable {
    enum Outcome: Sendable {
        case brought(MessagesAPIResponse)
        case unproven
        case unreachable
    }

    static let pageLimit = 50

    let store: ThreadSweepStore
    let messageService: any MessageServiceProviding

    func bring(_ messageId: String, into conversationId: String) async -> Outcome {
        guard let cursor = await store.cursor(conversationId) else { return .unproven }
        let languages = await ReaderPrism.requestedLanguages()
        do {
            let response = try await messageService.listAfter(
                conversationId: conversationId, after: cursor.addingTimeInterval(-0.001), limit: Self.pageLimit,
                includeReplies: true, includeTranslations: true, languages: languages
            )
            guard await store.engrave(response.data, conversationId, cursor),
                  response.data.contains(where: { $0.id == messageId }) else { return .unproven }
            return .brought(response)
        } catch {
            Logger.messages.error("Push sweep failed: \(error.localizedDescription, privacy: .public)")
            return .unreachable
        }
    }
}
