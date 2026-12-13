import Foundation

// MARK: - Un média de fournisseur, résolu chez le LECTEUR (#23146, décision #23141 § 7)

/// Ce que devient une référence de fournisseur une fois lue : ses octets, ou rien — retiré, fournisseur fermé,
/// hors ligne ou clé non servie. Jamais une URL : la vue ne charge rien elle-même.
public enum ProviderMediaLoad: Equatable, Sendable {
    case data(Data)
    case missing
}

/// Ce qui résout un `ProviderMediaRef` en ce qu'il montre.
public protocol ProviderMediaResolving: Sendable {
    /// Les octets déjà en mémoire, sans réseau : la première lecture d'une vue.
    func storedMedia(for ref: ProviderMediaRef) async -> Data?
    /// Les octets du média, résolus chez le fournisseur et chargés depuis son CDN ; jamais d'erreur.
    func media(for ref: ProviderMediaRef) async -> ProviderMediaLoad
}

/// **La résolution d'un GIF ou d'un sticker KLIPY par le destinataire (#23146).** La référence ne porte ni URL
/// ni fichier : le lecteur demande lui-même `items?slugs=` avec la clé de SA plateforme (#22989), puis charge le
/// rendu animé directement depuis le CDN de KLIPY — Meeshy ne copie, ne relaie et ne réhéberge rien.
///
/// - Les slugs que la liste montre en même temps partent en UNE requête : chaque demande attend `batchWindow`,
///   et toutes celles d'un même genre arrivées dans la fenêtre sont groupées (`KlipyClient` découpe au-delà de
///   ses lots).
/// - Ce qui est résolu se garde en MÉMOIRE seulement, borné, oublié à la fin du processus ou à la purge. Un
///   média que KLIPY a dit ne plus servir (réponse sans son slug) se garde `missingTTL` (cinq minutes) : une
///   bulle qui revient au défilement ne relance pas `items` à chaque passage. Un échec PASSAGER (hors ligne, clé
///   pas encore servie, erreur du fournisseur ou du CDN) ne se garde pas : la prochaine apparition redemande.
/// - Sans clé servie à iOS (`GET /api/v1/integrations`), tout est `missing` : la vue montre sa carte titrée.
public actor KlipyRefResolver: ProviderMediaResolving {
    /// Le résolveur de l'app, sur la clé que la passerelle sert à iOS, lue une fois par lancement.
    public static let shared = KlipyRefResolver(items: { await servedClient(by: ClientIntegrationsService.shared) })

    /// Le client KLIPY que la clé servie fait naître, ou `nil` sans clé.
    public static func servedClient(by integrations: any ClientIntegrationsProviding) async -> (any KlipyItemsReading)? {
        await integrations.integrations().klipy.map { KlipyClient(key: $0.key) }
    }

    /// Le plafond d'un média chargé en mémoire : un GIF tiers reste borné.
    public static let maxBytes = 15 * 1024 * 1024

    private struct Key: Hashable {
        let kind: KlipyKind
        let slug: String
    }

    /// Ce que dit le fournisseur d'un slug : servi, absent de sa réponse, ou rien (pas de réponse).
    private enum Lookup: Sendable {
        case found(KlipyRendition)
        case absent
        case unanswered
    }

    private enum Fetch: Sendable {
        case data(Data)
        case absent
        case failed
    }

    private let items: @concurrent @Sendable () async -> (any KlipyItemsReading)?
    private let transport: KlipyTransport
    private let batchWindow: Duration
    private let byteBudget: Int

    private var renditions: [Key: KlipyRendition] = [:]
    private var waiting: [KlipyKind: [String: [CheckedContinuation<Lookup, Never>]]] = [:]
    private var bytes: [Key: Data] = [:]
    private var recency: [Key] = []
    private var loading: [Key: Task<Fetch, Never>] = [:]
    private var missingSince: [Key: ContinuousClock.Instant] = [:]
    /// Le numéro de la session de lecture : une résolution partie avant une purge n'écrit plus rien après elle.
    private var generation = 0
    private let missingTTL: Duration
    private let clock = ContinuousClock()

    public init(items: @escaping @concurrent @Sendable () async -> (any KlipyItemsReading)?,
                transport: KlipyTransport = URLSessionKlipyTransport(),
                batchWindow: Duration = .milliseconds(60),
                byteBudget: Int = 32 * 1024 * 1024,
                missingTTL: Duration = .seconds(300)) {
        self.items = items
        self.transport = transport
        self.batchWindow = batchWindow
        self.byteBudget = byteBudget
        self.missingTTL = missingTTL
    }

    /// Oublie tout ce qui a été résolu : à la déconnexion et à la bascule de compte.
    public func purge() {
        generation += 1
        renditions = [:]
        bytes = [:]
        recency = []
        missingSince = [:]
        loading.values.forEach { $0.cancel() }
        loading = [:]
    }

    public func storedMedia(for ref: ProviderMediaRef) async -> Data? {
        guard let key = Self.key(of: ref) else { return nil }
        return bytes[key]
    }

    public func media(for ref: ProviderMediaRef) async -> ProviderMediaLoad {
        guard let key = Self.key(of: ref) else { return .missing }
        if let known = bytes[key] {
            touch(key)
            return .data(known)
        }
        if let since = missingSince[key], since.duration(to: clock.now) < missingTTL { return .missing }
        if let running = loading[key] {
            return Self.load(await running.value)
        }
        let started = generation
        let task = Task { await self.fetch(key) }
        loading[key] = task
        let outcome = await task.value
        guard started == generation else { return Self.load(outcome) }
        loading[key] = nil
        switch outcome {
        case .data(let data):
            missingSince[key] = nil
            remember(data, for: key)
        case .absent:
            missingSince[key] = clock.now
        case .failed:
            missingSince[key] = nil
        }
        return Self.load(outcome)
    }

    private static func load(_ outcome: Fetch) -> ProviderMediaLoad {
        if case .data(let data) = outcome { return .data(data) }
        return .missing
    }

    // MARK: Résolution groupée

    private func fetch(_ key: Key) async -> Fetch {
        switch await rendition(for: key) {
        case .absent: return .absent
        case .unanswered: return .failed
        case .found(let rendition):
            guard !Task.isCancelled, let data = await download(rendition.url) else { return .failed }
            return .data(data)
        }
    }

    private func rendition(for key: Key) async -> Lookup {
        if let known = renditions[key] { return .found(known) }
        return await withCheckedContinuation { continuation in
            let opensBatch = waiting[key.kind] == nil
            waiting[key.kind, default: [:]][key.slug, default: []].append(continuation)
            guard opensBatch else { return }
            let window = batchWindow
            // Le lot se vide même si l'attente est interrompue : aucune demande ne reste suspendue.
            Task {
                do { try await Task.sleep(for: window) } catch {}
                await self.flush(key.kind)
            }
        }
    }

    private func flush(_ kind: KlipyKind) async {
        guard let pending = waiting.removeValue(forKey: kind) else { return }
        let started = generation
        let served = await resolve(kind, slugs: Array(pending.keys))
        for (slug, continuations) in pending {
            let lookup: Lookup = served.map { answer in answer[slug].map(Lookup.found) ?? .absent } ?? .unanswered
            if case .found(let rendition) = lookup, started == generation {
                renditions[Key(kind: kind, slug: slug)] = rendition
            }
            continuations.forEach { $0.resume(returning: lookup) }
        }
    }

    /// Les rendus servis pour ces slugs, ou `nil` quand le fournisseur n'a pas répondu (aucune clé, hors ligne,
    /// erreur) : une absence ne se prouve que par une réponse.
    private func resolve(_ kind: KlipyKind, slugs: [String]) async -> [String: KlipyRendition]? {
        guard let client = await items(), let media = try? await client.items(kind, slugs: slugs) else { return nil }
        let wanted = Set(slugs)
        return media.reduce(into: [String: KlipyRendition]()) { found, item in
            if wanted.contains(item.id), found[item.id] == nil { found[item.id] = item.preview }
        }
    }

    // MARK: Octets

    private func download(_ url: URL) async -> Data? {
        guard KlipyDecoding.isKlipyMedia(url),
              let (data, status) = try? await transport.send(URLRequest(url: url)),
              (200..<300).contains(status), !data.isEmpty, data.count <= Self.maxBytes else { return nil }
        return data
    }

    private func remember(_ data: Data, for key: Key) {
        bytes[key] = data
        touch(key)
        var total = bytes.values.reduce(0) { $0 + $1.count }
        while total > byteBudget, recency.count > 1, let oldest = recency.first {
            recency.removeFirst()
            total -= bytes.removeValue(forKey: oldest)?.count ?? 0
        }
    }

    private func touch(_ key: Key) {
        recency.removeAll { $0 == key }
        recency.append(key)
    }

    private static func key(of ref: ProviderMediaRef) -> Key? {
        guard ref.provider == .klipy else { return nil }
        switch ref.media {
        case .gif: return Key(kind: .gifs, slug: ref.slug)
        case .sticker: return Key(kind: .stickers, slug: ref.slug)
        }
    }
}

// MARK: - Ce qui part quand on choisit un média KLIPY

extension ProviderMediaRef {
    /// La référence qu'envoie un GIF ou un sticker choisi dans le panneau (décision #23141 § 7) : son slug, son
    /// titre et les dimensions de son rendu — ni URL, ni fichier, ni `customer_id`. `nil` : le média ne
    /// s'envoie pas (slug hors grammaire), et le panneau ne doit pas le proposer.
    public init?(klipy media: KlipyMedia) {
        let kind: StickerProviderMedia
        switch media.kind {
        case .gifs: kind = .gif
        case .stickers: kind = .sticker
        }
        self.init(source: ProviderMediaSource(provider: StickerProvider.klipy.rawValue, media: kind.rawValue,
                                              slug: media.id, title: media.title,
                                              width: media.full.width, height: media.full.height))
    }
}
