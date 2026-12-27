import Foundation
import Combine
import MeeshySDK
import os

/// In-memory + disk cache of `LinkMetadata` keyed by canonical URL.
/// Lives in the app target (not the SDK) because it binds `LinkPreviewSources`
/// to the persistence layer with a concrete TTL strategy — the SDK stays
/// dependency-minimal and the app decides retention.
///
/// Entries older than `maxAge` are evicted at load time so the cache never
/// serves metadata that predates a site redesign by more than a week.
@MainActor
final class LinkPreviewStore: ObservableObject {
    // iOS 26.1 : deinit synthétisée ISOLÉE (SE-0466, isolation MainActor par
    // défaut) → double-free `pointer being freed was not allocated` (abrt)
    // au démontage hors d'une tâche (test XCTest synchrone, vue démontée).
    // Garde : MainActorDeinitSourceGuardTests / MeeshyUIDeinitSourceGuardTests.
    nonisolated deinit {}
    static let shared = LinkPreviewStore()

    private let sources: LinkPreviewSources
    private let file: URL
    private let maxAge: TimeInterval = 7 * 24 * 3600
    /// Negative cache: URLs we've tried and failed (404 / non-HTML / empty OG)
    /// are remembered briefly so we don't hammer the same host over and over.
    private let negativeCacheDuration: TimeInterval = 30 * 60
    /// Un silence de Meeshy ne dit pas s'il est définitif (page muette, place prise, délai) : il ne vaut que le temps
    /// où la passerelle s'en souvient elle-même.
    private let silenceDuration: TimeInterval = 2 * 60

    @Published private(set) var cache: [String: LinkMetadata] = [:]
    /// Jusqu'à quand une adresse sans aperçu ne se redemande pas.
    private var restingUntil: [String: Date] = [:]
    /// Une même adresse vue à plusieurs endroits ne se lit qu'une fois.
    private var inFlight: [String: Task<LinkMetadata?, Never>] = [:]
    /// Faux dès qu'une passerelle plus ancienne, ou un compte invité, a refusé : l'appareil lit alors lui-même.
    private var meeshyReads = true
    private var cancellables = Set<AnyCancellable>()

    private let encoder: JSONEncoder = {
        let e = MeeshyCoders.encoder(.persistence)
        return e
    }()
    private let decoder: JSONDecoder = {
        let d = MeeshyCoders.decoder(.persistence)
        return d
    }()

    init(sources: LinkPreviewSources = LinkPreviewSources(), file: URL = LinkPreviewStore.cacheFileURL()) {
        self.sources = sources
        self.file = file
        Self.removeLegacyBackedUpCache(inDocuments: FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0])
        self.cache = Self.loadFromDisk(file, decoder: decoder, maxAge: maxAge)
        wireAuthLogoutHook()
    }

    // MARK: - Session quiesce (P1, Q2 — logout)

    /// Q2 — privacy : un link preview révèle les sites partagés (potentiellement
    /// des URLs privées Notion / Google Doc / Slack). Au logout, purge le cache
    /// disque pour qu'un user B sur le même device ne puisse pas lire les
    /// previews du user A via dump / forensic. Pattern calqué sur
    /// `ConversationAudioCoordinator.wireAuthLogoutHook`.
    private func wireAuthLogoutHook() {
        AuthManager.shared.$isAuthenticated
            .removeDuplicates()
            .dropFirst()
            .filter { !$0 }
            .receive(on: DispatchQueue.main)
            .sink { [weak self] _ in self?.clearAll() }
            .store(in: &cancellables)
    }

    func metadata(for urlString: String) -> LinkMetadata? {
        cache[urlString]
    }

    /// Awaitable resolution driving `LinkPreviewCard`'s LOCAL `@State` so the
    /// card does NOT observe the global `@Published cache` — otherwise EVERY
    /// link card in the conversation re-evaluates its body each time ANY URL's
    /// metadata lands (the "recompute every time" the user reported). Returns the
    /// cached metadata immediately, a known-failed `nil` while the address rests,
    /// else reads ONCE and records the preview on disk or the rest period.
    ///
    /// - Parameter reading: qui lit la page. Sans réponse de l'appelant, l'appareil — jamais Meeshy (#26656).
    func resolvedMetadata(for urlString: String, reading: LinkPreviewReading = .onDevice) async -> LinkMetadata? {
        let known = cache[urlString]
        if let known, !sources.images.isMissing(from: known) { return known }
        let words = known?.withoutImage
        guard sources.allowsReading(), !isResting(urlString) else { return words }
        if let ongoing = inFlight[urlString] { return await ongoing.value ?? words }
        let task = Task { await read(urlString, reading: reading) }
        inFlight[urlString] = task
        let metadata = await task.value
        if inFlight[urlString] == task { inFlight[urlString] = nil }
        return metadata ?? words
    }

    private func read(_ urlString: String, reading: LinkPreviewReading) async -> LinkMetadata? {
        guard reading == .throughMeeshy, meeshyReads else { return await readPage(urlString) }
        let answer = await sources.meeshy.preview(of: urlString)
        guard !Task.isCancelled else { return nil }
        switch answer {
        case .read(let served):
            return await keep(served, for: urlString)
        case .silent, .failed:
            rest(urlString, for: silenceDuration)
            return nil
        case .notOffered:
            meeshyReads = false
            return await readPage(urlString)
        }
    }

    private func readPage(_ urlString: String) async -> LinkMetadata? {
        let metadata = await sources.page(urlString)
        guard !Task.isCancelled else { return nil }
        guard let metadata else {
            rest(urlString, for: negativeCacheDuration)
            return nil
        }
        record(metadata, for: urlString)
        return metadata
    }

    private func keep(_ served: ServedLinkPreview, for urlString: String) async -> LinkMetadata? {
        var address: String?
        if let picture = served.image?.bytes { address = await sources.images.keep(picture, for: urlString) }
        guard !Task.isCancelled else { return nil }
        let metadata = LinkMetadata(id: urlString, title: served.title, description: served.description,
                                    imageURL: address, siteName: served.siteName ?? URL(string: urlString)?.host)
        guard metadata.hasAnyVisibleField else {
            rest(urlString, for: silenceDuration)
            return nil
        }
        record(metadata, for: urlString)
        return metadata
    }

    private func record(_ metadata: LinkMetadata, for urlString: String) {
        cache = Self.bounded(cache.merging([urlString: metadata]) { _, new in new }, limit: Self.maxEntries)
        persist()
    }

    private func isResting(_ urlString: String) -> Bool {
        restingUntil[urlString].map { $0 > sources.now() } ?? false
    }

    /// Les échecs expirés partent à chaque nouvel échec : sans ce ménage, l'ensemble ne faisait que grossir.
    private func rest(_ urlString: String, for duration: TimeInterval) {
        let now = sources.now()
        restingUntil = restingUntil.filter { $0.value > now }
        restingUntil[urlString] = now.addingTimeInterval(duration)
    }

    /// Plafond des aperçus gardés : chaque lien distinct s'ajoutait, et chaque ajout ré-encodait tout le fichier.
    static let maxEntries = 500

    /// Les `limit` aperçus les plus récents (`fetchedAt`).
    nonisolated static func bounded(_ entries: [String: LinkMetadata], limit: Int) -> [String: LinkMetadata] {
        guard entries.count > limit else { return entries }
        let kept = entries.sorted { $0.value.fetchedAt > $1.value.fetchedAt }.prefix(limit)
        return Dictionary(uniqueKeysWithValues: kept.map { ($0.key, $0.value) })
    }

    func clearAll() {
        inFlight.values.forEach { $0.cancel() }
        inFlight.removeAll()
        cache.removeAll()
        restingUntil.removeAll()
        meeshyReads = true
        FileManager.default.removeItemLogging(at: file, context: "link preview cache reset", logger: Logger.linkPreview)
    }

    // MARK: - Persistence

    private func persist() {
        let snapshot = cache
        let encoder = self.encoder
        let file = self.file
        Task.detached(priority: .utility) {
            guard let data = encoder.encodeOrLog(snapshot, field: "link previews", logger: Logger.linkPreview) else { return }
            do {
                try FileManager.default.createDirectory(at: file.deletingLastPathComponent(), withIntermediateDirectories: true)
                try data.write(to: file, options: .atomic)
            } catch {
                Logger.linkPreview.error("Link preview cache not written, previews will be refetched: \(error.localizedDescription, privacy: .public)")
            }
        }
    }

    /// Le cache vit dans `Library/Caches` : un cache, purgeable par le système,
    /// jamais sauvegardé. Il a vécu dans `Documents/meeshy_cache/`, que iCloud et
    /// Finder SAUVEGARDENT : l'adresse d'une page lue dans une conversation —
    /// chiffrée comprise —, son titre et sa description partaient dans la
    /// sauvegarde, hors de l'appareil (#12768).
    nonisolated static let fileName = "link_preview_cache.json"

    nonisolated static func cacheFileURL(fileManager: FileManager = .default) -> URL {
        fileManager.urls(for: .cachesDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("link_previews", isDirectory: true)
            .appendingPathComponent(fileName)
    }

    /// La copie que les versions précédentes laissaient dans `Documents/`.
    nonisolated static func legacyBackedUpCacheFile(inDocuments documents: URL) -> URL {
        documents.appendingPathComponent("meeshy_cache", isDirectory: true).appendingPathComponent(fileName)
    }

    /// Efface cette copie : la sauvegarde suivante ne la porte plus.
    nonisolated static func removeLegacyBackedUpCache(inDocuments documents: URL) {
        let legacy = legacyBackedUpCacheFile(inDocuments: documents)
        guard FileManager.default.fileExists(atPath: legacy.path) else { return }
        FileManager.default.removeItemLogging(at: legacy, context: "link preview cache left in Documents", logger: Logger.linkPreview)
    }

    private static func loadFromDisk(_ url: URL, decoder: JSONDecoder, maxAge: TimeInterval) -> [String: LinkMetadata] {
        // Le `fileExists` ci-dessus filtre le cas « pas encore de cache » :
        // un échec de lecture ici est une vraie I/O.
        guard FileManager.default.fileExists(atPath: url.path) else { return [:] }
        let data: Data
        do {
            data = try Data(contentsOf: url)
        } catch {
            Logger.linkPreview.error("Link preview cache present but unreadable: \(error.localizedDescription, privacy: .public)")
            return [:]
        }
        guard let decoded = decoder.decodeOrLog([String: LinkMetadata].self, from: data, field: "link previews", logger: Logger.linkPreview) else {
            return [:]
        }
        let cutoff = Date().addingTimeInterval(-maxAge)
        return bounded(decoded.filter { _, metadata in metadata.fetchedAt >= cutoff }, limit: maxEntries)
    }
}

private extension LinkMetadata {
    var withoutImage: LinkMetadata {
        LinkMetadata(id: id, title: title, description: description, imageURL: nil, siteName: siteName, fetchedAt: fetchedAt)
    }
}

// MARK: - Logger Extension

private extension Logger {
    nonisolated static let linkPreview = MeeshyLog.logger(.linkPreview)
}
