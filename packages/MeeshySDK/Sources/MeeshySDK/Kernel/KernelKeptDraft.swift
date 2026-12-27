import CryptoKit
import Foundation
import os

/// Un contenu EN CLAIR lu par fenêtres : un fichier de plusieurs Gio se scelle part après part sans tenir en mémoire.
public protocol KernelPlainSource: Sendable {
    var size: Int { get }
    /// Exactement `length` octets à partir de `offset`.
    func read(offset: Int, length: Int) throws -> Data
}

/// Des octets en mémoire, ou projetés depuis un fichier (`Data(contentsOf:options: .mappedIfSafe)`).
public struct KernelDataSource: KernelPlainSource {
    private let data: Data

    public init(_ data: Data) { self.data = data }

    public var size: Int { data.count }

    public func read(offset: Int, length: Int) throws -> Data {
        guard offset >= 0, length >= 0, offset + length <= data.count else { throw KernelCrypto.Failure.malformed }
        return data.subdata(in: data.startIndex + offset..<data.startIndex + offset + length)
    }
}

/// Les pièces bout à bout, puis des zéros jusqu'à `size` : aucun clair n'est assemblé sur le disque.
struct KernelKeptContent: KernelPlainSource {
    let files: [any KernelPlainSource]
    let size: Int

    func read(offset: Int, length: Int) throws -> Data {
        var window = Data(count: length)
        let end = offset + length
        var start = 0
        for file in files {
            let from = max(offset, start), until = min(end, start + file.size)
            if from < until {
                let bytes = try file.read(offset: from - start, length: until - from)
                guard bytes.count == until - from else { throw KernelCrypto.Failure.malformed }
                window.replaceSubrange((from - offset)..<(until - offset), with: bytes)
            }
            start += file.size
            if start >= end { break }
        }
        return window
    }
}

/// L'issue d'une composition. Rien n'est encore parti.
public enum KernelKeptComposition: Sendable {
    case ready(KernelKeptDraft)
    /// Plus d'1 Mio de texte, ou plus de 3,5 Gio de fichiers : la garde se refuse, rien ne se tronque.
    case tooLarge
    /// Ce que l'app a donné ne se relirait pas.
    case invalid
}

/// Un message ou un signet FIGÉ, prêt à être gardé pour UN compte. Son identifiant et sa clé naissent avec lui : un nouvel essai réutilise
/// CET objet et renvoie donc exactement le même corps. Rien d'arrivé après n'y entre.
///
/// Son texte et sa clé restent en mémoire tant qu'il peut repartir. Gardé, refusé ou coupé par la sortie du Kernel, il les
/// perd de lui-même ; sinon l'app l'abandonne (`KernelKeptFolder.abandon`), ou le jette au verrouillage et à la déconnexion.
public final class KernelKeptDraft: Sendable, KernelKeptPrivate {
    struct Body: Sendable {
        let itemKey: SymmetricKey
        let manifestJSON: Data
        let content: KernelKeptContent
    }

    private struct State {
        var body: Body?
        var depositId: String?
        var keptId: String?
        /// La passerelle a dit cet élément validé : seul un retrait réussi permet alors de dire que rien n'est gardé.
        var isValidated = false
        /// La validation est partie : sans réponse lue, la passerelle a pu garder l'élément.
        var isCommitSent = false
        /// Un retrait est parti sans que la passerelle le refuse : l'élément a pu disparaître, en tout ou en partie.
        var isWithdrawalUnsure = false
        var isAbandoned = false
        var isBusy = false
        var waiting: [CheckedContinuation<Void, Never>] = []

        var mayBeKept: Bool { keptId == nil && depositId != nil && (isCommitSent || isValidated) }

        mutating func stays(_ id: String) {
            keptId = id
            depositId = nil
            body = nil
        }
    }

    private static let maxPreviews = 4

    public let clientItemId = UUID().uuidString
    /// L'objet et la version de ce qui est figé, pour le chercher avant de le garder ; `nil` pour un message sans identifiant. Il ne part
    /// que dans le manifeste scellé.
    public let object: KernelObjectReading?
    /// Le compte qui l'a préparé, le seul pour qui il se garde. Il ne part jamais.
    let account: String
    /// Le parcours qui l'a commencé.
    let origin = KernelDepositOrigin()
    private let state: OSAllocatedUnfairLock<State>

    private init(body: Body, object: KernelObjectReading?, account: String) {
        self.object = object
        self.account = account
        state = OSAllocatedUnfairLock(initialState: State(body: body))
    }

    /// Le clair figé ; `nil` une fois le brouillon gardé, refusé, abandonné ou jeté.
    var body: Body? { state.withLock { $0.body } }
    var keptId: String? { state.withLock { $0.keptId } }
    var isAbandoned: Bool { state.withLock { $0.isAbandoned } }
    var isCommitSent: Bool { state.withLock { $0.isCommitSent } }
    var isWithdrawalUnsure: Bool { state.withLock { $0.isWithdrawalUnsure } }
    var isValidated: Bool { state.withLock { $0.isValidated } }
    var depositId: String? { state.withLock { $0.depositId } }

    public var provenance: KernelDepositProvenance { origin.provenance }

    func deposited(_ id: String, isValidated: Bool) {
        state.withLock {
            $0.depositId = id
            $0.isValidated = isValidated
        }
    }

    /// La validation part. `false` si l'on y a renoncé : elle ne doit pas partir.
    func commitSent() -> Bool {
        state.withLock {
            guard !$0.isAbandoned else { return false }
            $0.isCommitSent = true
            return true
        }
    }

    /// La passerelle n'a plus l'élément : rien n'en est gardé, un nouvel essai dépose à neuf.
    func withdrawn() {
        state.withLock {
            $0.depositId = nil
            $0.isValidated = false
            $0.isCommitSent = false
            $0.isWithdrawalUnsure = false
        }
    }

    func withdrawalUnanswered() { state.withLock { $0.isWithdrawalUnsure = true } }

    /// La validation est partie, ou a été confirmée, sans qu'on sache si l'élément est resté : ni gardé, ni retiré. Se lit sans
    /// rien jeter, et `discard()` ne la change pas.
    public var mayBeKept: Bool { state.withLock { $0.mayBeKept } }

    /// Jette le texte et la clé, tout de suite et sans réseau ; une garde en cours s'arrête et retire son dépôt. À appeler au
    /// verrouillage et à la déconnexion. Un message déjà gardé le reste, et se dit gardé ; une validation partie dont on ignore
    /// l'effet se dit `.unconfirmed`.
    @discardableResult
    public func discard() -> KernelKeptOutcome {
        state.withLock {
            if let id = $0.keptId { return .kept(id: id) }
            $0.isAbandoned = true
            $0.body = nil
            return $0.mayBeKept ? .unconfirmed : .abandoned
        }
    }

    /// La passerelle a validé. `false` si l'on y a renoncé entre-temps : l'élément est alors à retirer.
    func kept(_ id: String) -> Bool {
        state.withLock {
            $0.isValidated = true
            guard !$0.isAbandoned else { return false }
            $0.stays(id)
            return true
        }
    }

    /// Validé, abandonné, puis retrait refusé par la passerelle : il est gardé.
    func stays(_ id: String) { state.withLock { $0.stays(id) } }

    /// Une seule garde à la fois : la suivante attend, puis lit ce que la première a laissé.
    func takeTurn() async {
        await withCheckedContinuation { turn in
            let isMine = state.withLock { state in
                if state.isBusy { state.waiting.append(turn) }
                defer { state.isBusy = true }
                return !state.isBusy
            }
            if isMine { turn.resume() }
        }
    }

    func endTurn() {
        state.withLock { state -> CheckedContinuation<Void, Never>? in
            guard !state.waiting.isEmpty else {
                state.isBusy = false
                return nil
            }
            return state.waiting.removeFirst()
        }?.resume()
    }

    /// Fige `message`. `files` porte le contenu de chaque pièce, au même rang que `message.pieces` ; `offset` et `size` se
    /// calculent d'après eux. `account` : le compte connecté. Une citation retenue ne garde que son genre. Quatre vignettes au plus ; elles partent toutes avant qu'un texte trop long soit refusé.
    public static func compose(_ message: KernelKeptMessage, files: [any KernelPlainSource], account: String,
                               addedAt: Date = Date()) -> KernelKeptComposition {
        guard !account.allSatisfy(\.isWhitespace), message.pieces.count == files.count, files.allSatisfy({ $0.size >= 1 }) else { return .invalid }
        guard files.allSatisfy({ $0.size <= KernelCrypto.maxPlainSize }),
              let plainSize = KernelKept.paddedContentSize(files.reduce(0) { $0 + $1.size }) else { return .tooLarge }
        var placed = message
        if let quote = message.quote, quote.withheld == true { placed.quote = KernelKeptQuote(kind: quote.kind, withheld: true) }
        var offset = 0
        for (rank, file) in files.enumerated() {
            placed.pieces[rank].offset = offset
            placed.pieces[rank].size = file.size
            offset += file.size
        }
        do {
            let object = KernelObject(placed)
            let json = try manifest(keeping(maxPreviews, previewsOf: placed), object, kind: KernelKept.kindMessage, plainSize: plainSize, addedAt: addedAt)
                ?? manifest(keeping(0, previewsOf: placed), object, kind: KernelKept.kindMessage, plainSize: plainSize, addedAt: addedAt)
            guard let json else { return .tooLarge }
            let read = KernelKept.open(json, partCount: KernelCrypto.partCount(plainSize: plainSize))
            guard case .message = read.reading else { return .invalid }
            return .ready(KernelKeptDraft(body: Body(itemKey: KernelCrypto.randomKey(), manifestJSON: json,
                                                     content: KernelKeptContent(files: files, size: plainSize)), object: read.object, account: account))
        } catch {
            return .invalid
        }
    }

    /// Fige un signet. Son manifeste et son contenu ont la taille de ceux du plus petit message.
    public static func compose(_ link: KernelKeptLink, account: String, addedAt: Date = Date()) -> KernelKeptComposition {
        guard !account.allSatisfy(\.isWhitespace), let plainSize = KernelKept.paddedContentSize(0) else { return .invalid }
        do {
            guard let json = try manifest(link, KernelObject(link), kind: link.kind, plainSize: plainSize, addedAt: addedAt) else { return .tooLarge }
            let read = KernelKept.open(json, partCount: KernelCrypto.partCount(plainSize: plainSize))
            guard case .link(link) = read.reading else { return .invalid }
            return .ready(KernelKeptDraft(body: Body(itemKey: KernelCrypto.randomKey(), manifestJSON: json,
                                                     content: KernelKeptContent(files: [], size: plainSize)), object: read.object, account: account))
        } catch {
            return .invalid
        }
    }

    private static func keeping(_ limit: Int, previewsOf message: KernelKeptMessage) -> KernelKeptMessage {
        var kept = message
        var left = limit
        for rank in kept.pieces.indices where kept.pieces[rank].preview != nil {
            if left > 0 { left -= 1 } else { kept.pieces[rank].preview = nil }
        }
        return kept
    }

    private struct Manifest<KeptBody: Encodable>: Encodable {
        struct Kept: Encodable {
            let v = KernelKept.version
            let kind: String
            let body: KeptBody
        }

        let name = KernelKept.name
        let mimeType = KernelKept.mimeType
        let plainSize: Int
        /// En secondes depuis 2001, comme `KernelManifest`.
        let addedAt: Date
        let kept: Kept
        let object: String?
        let pad: String
    }

    /// Le JSON bourré à son palier, marque comptée ; `nil` au-delà de la borne. La marque s'omet si elle seule la fait dépasser.
    private static func manifest(_ body: some Encodable, _ object: KernelObject?, kind: String, plainSize: Int, addedAt: Date) throws -> Data? {
        try manifest(body, mark: object?.mark, kind: kind, plainSize: plainSize, addedAt: addedAt)
            ?? object.flatMap { _ in try manifest(body, mark: nil, kind: kind, plainSize: plainSize, addedAt: addedAt) }
    }

    private static func manifest(_ body: some Encodable, mark: String?, kind: String, plainSize: Int, addedAt: Date) throws -> Data? {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys, .withoutEscapingSlashes]
        func json(pad: String) throws -> Data {
            try encoder.encode(Manifest(plainSize: plainSize, addedAt: addedAt, kept: .init(kind: kind, body: body), object: mark, pad: pad))
        }
        let bare = try json(pad: "").count
        guard let padded = KernelKept.paddedManifestSize(bare) else { return nil }
        return try json(pad: String(repeating: " ", count: padded - bare))
    }
}
