/// Règles du tray de stories, sans état ni dépendance UI : tri, fusion d'un
/// groupe, applications des événements socket (vu, édition, traductions,
/// réactions) et insertion d'un item — chaque fonction prend le tableau de
/// groupes en `inout` et rend si elle a touché quelque chose. `StoryViewModel`
/// garde l'état (`storyGroups`), la persistance du cache et les effets.
///
/// Extrait de `StoryViewModel.swift`.

import Foundation
import SwiftUI
import os
import MeeshySDK

enum StoryTrayRules {

    /// Mimics the sort applied by `Array<APIPost>.toStoryGroups(currentUserId:)`
    /// so the tray ordering stays consistent between cold-start (REST fetch)
    /// and live updates (Socket.IO sink).
    static func sort(_ groups: inout [StoryGroup], currentUserId: String?) {
        groups.sort { a, b in
            if let uid = currentUserId {
                if a.id == uid { return true }
                if b.id == uid { return false }
            }
            if a.hasUnviewed != b.hasUnviewed { return a.hasUnviewed }
            return (a.latestStory?.createdAt ?? .distantPast) > (b.latestStory?.createdAt ?? .distantPast)
        }
    }

    /// L'ordre du bandeau une fois le lecteur refermé (#24812) : les groupes qu'on vient de voir passent
    /// derrière les non vus. `nil` quand l'ordre tient déjà — le bandeau ne se repeint pas pour rien.
    static func settledOrder(_ groups: [StoryGroup], currentUserId: String?) -> [StoryGroup]? {
        var settled = groups
        sort(&settled, currentUserId: currentUserId)
        return settled.map(\.id) == groups.map(\.id) ? nil : settled
    }

    /// Fusion d'UN groupe fraîchement converti dans le tray (voir
    /// `StoryViewModel.insertOrMergeStoryGroups` pour le contrat).
    static func merge(
        _ newGroup: StoryGroup,
        into groups: inout [StoryGroup],
        selfId: String?,
        replacingExisting: Bool
    ) {
        if let idx = groups.firstIndex(where: { $0.id == newGroup.id }) {
            let isOwnGroup = newGroup.id == selfId
            var stories = groups[idx].stories
            for story in newGroup.stories {
                if let j = stories.firstIndex(where: { $0.id == story.id }) {
                    guard replacingExisting else { continue }
                    var replacement = story
                    // Monotone raffinée : cède quand le CONTENU a été édité
                    // après la vue locale (reset d'engagement) — jamais pour
                    // ses propres stories (état « vu » client-only).
                    if stories[j].isViewed && !replacement.isViewed,
                       isOwnGroup || StoryViewModel.shouldKeepLocalViewed(
                           localViewedAt: stories[j].viewedAt,
                           contentEditedAt: replacement.contentEditedAt
                       ) {
                        replacement.isViewed = true
                        replacement.viewedAt = stories[j].viewedAt
                    }
                    stories[j] = replacement
                } else {
                    stories.append(story)
                }
            }
            stories.sort { $0.createdAt < $1.createdAt }
            groups[idx] = groups[idx].with(stories: stories)
        } else {
            groups.append(newGroup)
        }
    }

    /// `story:viewed` — `true` quand la story est dans le tray.
    ///
    /// **Cet événement n'apporte qu'un COMPTEUR, jamais une marque de lecture**
    /// (#20457). Il ne part JAMAIS pour soi — son producteur l'abandonne quand
    /// le viewer est l'auteur (`routes/social/events.ts` : `post.authorId ===
    /// actor.userId` ⇒ `return`) et son unique destinataire est la feed room de
    /// l'AUTEUR : il annonce la vue d'un TIERS. Y dériver `isViewed` marquait
    /// donc la story de l'auteur « vue » dans son propre plateau dès qu'une
    /// autre personne l'ouvrait — elle sortait des bulles fraîches et descendait
    /// au tri sans qu'il l'ait lui-même jamais ouverte.
    ///
    /// `isViewed` dit « MOI, le lecteur, j'ai vu cette story » : il se dérive de
    /// la lecture LOCALE (`StoryViewedLedger`, `markViewed`), et d'elle seule.
    /// Le correctif n'est pas de comparer le viewer à soi — ce test serait
    /// toujours vrai, le serveur n'émettant jamais vers l'auteur.
    static func applyViewed(_ viewedData: SocketStoryViewedData, to groups: inout [StoryGroup]) -> Bool {
        for i in groups.indices {
            if let j = groups[i].stories.firstIndex(where: { $0.id == viewedData.storyId }) {
                var updatedStories = groups[i].stories
                // viewCount = total autoritatif porté par l'event ; toujours appliqué.
                // (Avant : ignoré → le compteur de vues restait stale chez l'auteur
                // qui regarde sa propre story pendant que des viewers arrivent.)
                updatedStories[j].viewCount = viewedData.viewCount
                groups[i] = groups[i].with(stories: updatedStories)
                return true
            }
        }
        return false
    }

    /// `story:updated` pour UN groupe converti — `true` quand le groupe est
    /// dans le tray.
    static func applyUpdate(
        _ updatedGroup: StoryGroup,
        engagementReset: Bool,
        selfId: String?,
        to groups: inout [StoryGroup]
    ) -> Bool {
        guard let groupIdx = groups.firstIndex(where: { $0.id == updatedGroup.id }) else { return false }
        let isOwnGroup = updatedGroup.id == selfId
        var stories = groups[groupIdx].stories
        for newStory in updatedGroup.stories {
            if let storyIdx = stories.firstIndex(where: { $0.id == newStory.id }) {
                var replacement = newStory
                // Local-first : `isViewed` est posé en optimiste par markViewed
                // (fire-and-forget) ; le serveur peut lagger → un `isViewedByMe`
                // stale dans story:updated reverterait l'anneau en « non-vu ».
                // Viewed est MONOTONE (une fois vu, reste vu) — SAUF quand
                // l'édition a remis l'engagement à zéro (flag de l'event, ou
                // `contentEditedAt` postérieur à la vue locale pour le chemin
                // REST). Même garde que fetchStoriesFromNetwork.
                if stories[storyIdx].isViewed && !replacement.isViewed,
                   isOwnGroup || (!engagementReset && StoryViewModel.shouldKeepLocalViewed(
                       localViewedAt: stories[storyIdx].viewedAt,
                       contentEditedAt: replacement.contentEditedAt
                   )) {
                    replacement.isViewed = true
                    replacement.viewedAt = stories[storyIdx].viewedAt
                }
                stories[storyIdx] = replacement
            }
        }
        groups[groupIdx] = groups[groupIdx].with(stories: stories)
        return true
    }

    /// Applique `mutation` à la story `postId` du premier groupe qui la porte —
    /// `false` quand elle n'est pas dans le tray.
    static func mutateStory(
        postId: String,
        in groups: inout [StoryGroup],
        _ mutation: (inout StoryItem) -> Void
    ) -> Bool {
        for i in groups.indices {
            guard let j = groups[i].stories.firstIndex(where: { $0.id == postId }) else { continue }
            var stories = groups[i].stories
            mutation(&stories[j])
            groups[i] = groups[i].with(stories: stories)
            return true
        }
        return false
    }

    /// Increment or decrement the story's `reactionCount` and toggle the
    /// current viewer's emoji presence in `currentUserReactions` if the
    /// event was triggered by this device.
    static func applyReactionDelta(
        to item: inout StoryItem,
        emoji: String,
        userId: String,
        myId: String?,
        delta: Int
    ) {
        item.reactionCount = max(0, item.reactionCount + delta)
        if let myId, userId == myId {
            var mine = item.currentUserReactions ?? []
            if delta > 0 {
                if !mine.contains(emoji) { mine.append(emoji) }
            } else {
                mine.removeAll { $0 == emoji }
            }
            item.currentUserReactions = mine
        }
    }

    /// Insertion dédupliquée par id d'un item sous le groupe de son auteur
    /// (créé en tête si absent).
    static func insert(
        _ item: StoryItem,
        authorId: String,
        authorName: String,
        authorAvatar: String?,
        into groups: inout [StoryGroup]
    ) {
        if let idx = groups.firstIndex(where: { $0.id == authorId }) {
            var updated = groups[idx].stories
            // Déduplication par id : un insert optimiste suivi de l'écho serveur /
            // socket (ou d'un 2e chemin de publish) ne doit JAMAIS produire deux
            // entrées identiques dans le groupe — sinon le viewer affiche la même
            // story deux fois (2 segments de progression identiques).
            if let existing = updated.firstIndex(where: { $0.id == item.id }) {
                updated[existing] = item
            } else {
                updated.append(item)
            }
            groups[idx] = groups[idx].with(stories: updated)
        } else {
            groups.insert(StoryGroup(
                id: authorId,
                username: authorName,
                avatarColor: DynamicColorGenerator.colorForName(authorName),
                avatarURL: authorAvatar,
                stories: [item]
            ), at: 0)
        }
    }
}

extension StoryTrayRules {
    /// Les groupes qu'une story lue À L'UNITÉ (lien, notification, cache) ouvre
    /// dans le tray. Exception AUTEUR (cohérente avec `purgeDeadStories`) : mes
    /// propres stories expirées restent chargeables. Une story expirée dont le
    /// lecteur détient un droit de référence ACCORDÉ reste ouvrable : le droit se
    /// DÉCLARE (`referenceAccess`), il ne se déduit jamais de `expiresAt`.
    static func openableGroups(of post: APIPost, myId: String?) -> [StoryGroup] {
        [post].toStoryGroups(currentUserId: myId).compactMap { group in
            let alive = group.id == myId
                ? group.stories
                : group.stories.filter { !$0.isExpired() || $0.referenceAccess == .granted }
            return alive.isEmpty ? nil : group.with(stories: alive)
        }
    }
}

extension StoryTrayRules {
    /// Au-delà, le tray servi n'a plus mes stories expirées (`EPHEMERAL_AUTHOR_ARCHIVE_MS`, gateway) : elles viennent
    /// de l'archive de « Mes stories ».
    static let authorArchiveWindow: TimeInterval = 7 * 24 * 60 * 60

    /// Ce que la lecture entière ne sert jamais, et que son remplacement effacerait : les stories en attente d'envoi,
    /// et celles de l'archive de `ownerId` quand le tray l'a déjà reçue.
    static func unserved(in groups: [StoryGroup], archiveOf ownerId: String?, now: Date = Date()) -> [StoryGroup] {
        let archiveFloor = now.addingTimeInterval(-authorArchiveWindow)
        return groups.compactMap { group in
            let held = group.stories.filter { story in
                PendingStoryMarker.isPending(storyId: story.id)
                    || (group.id == ownerId && story.isExpired(at: archiveFloor))
            }
            return held.isEmpty ? nil : group.with(stories: held)
        }
    }
}

/// Les stories que la barre a reçues EN DIRECT (`story:created`, et
/// `post:reposted` d'une republication en story — #14484).
///
/// Une passe complète REMPLACE le tray par sa page ; une page partie avant
/// l'annonce ne la porte pas, et le remplacement l'effaçait jusqu'à la passe
/// suivante. La passe relève `mark` à son départ et `joining` lui rend ce qui a
/// été annoncé depuis : la version servie l'emporte, l'annonce comble le
/// manque. Une story retirée entre-temps est oubliée (`forget`) — sans quoi la
/// passe la ressusciterait. Borné à `capacity` annonces.
struct StoryTrayAnnouncements {
    static let capacity = 50

    private struct Entry {
        let sequence: Int
        let post: APIPost
    }

    private var entries: [Entry] = []
    private(set) var mark = 0

    /// Une republication n'entre dans la barre que servie EN STORY ; dans le fil
    /// (POST, REEL) ou en statut, elle vit ailleurs.
    static func story(announcedBy event: SocketPostRepostedData) -> APIPost? {
        event.repost.type?.uppercased() == PostType.story.rawValue ? event.repost : nil
    }

    mutating func record(_ post: APIPost) {
        entries = Array((entries + [Entry(sequence: mark, post: post)]).suffix(Self.capacity))
        mark += 1
    }

    mutating func forget(_ storyId: String) {
        entries.removeAll { $0.post.id == storyId }
    }

    func joining(since passMark: Int, _ served: [APIPost]) -> [APIPost] {
        let announced = entries.filter { $0.sequence >= passMark }.map(\.post)
        return (served + announced).reduce(into: (seen: Set<String>(), posts: [APIPost]())) { acc, post in
            guard acc.seen.insert(post.id).inserted else { return }
            acc.posts.append(post)
        }.posts
    }
}

extension StoryViewModel {
    /// Une story annoncée en direct entre dans la barre sans doublon ni perte de
    /// l'état « vu » (`insertOrMergeStoryGroups`, `replacingExisting: false`).
    func adoptAnnounced(_ post: APIPost) {
        trayAnnouncements.record(post)
        insertOrMergeStoryGroups([post].toStoryGroups(currentUserId: AuthManager.shared.currentUser?.id))
    }
}

/// Lecture paginée du tray : suit `pagination.nextCursor` tant que le serveur
/// annonce `hasMore`, dans la limite de `StoryViewModel.maxTrayPagesPerPass`.
///
/// La page est FILTRÉE par `updatedAt` mais ORDONNÉE par `(createdAt, id)`,
/// et son curseur porte sur ce même couple : paginer parcourt donc la
/// fenêtre EXACTEMENT, sans saut ni doublon. C'est ce qui distingue ce cas
/// de celui des conversations (cycle 79), où escalader vers un fetch complet
/// était le seul recours — ici le fetch complet emprunte la MÊME route
/// plafonnée à 50 : il ne rattraperait rien.
///
/// Avant ce drain, `hasMore`/`nextCursor` n'avaient AUCUN lecteur dans tout
/// le dépôt : le tray était silencieusement coupé à 50 stories pour tout le
/// monde, delta comme fetch complet.
struct StoryTrayPager {
    let storyService: StoryServiceProviding
    let presence: ServedPresenceReconciling = PresenceManager.live

    /// Résultat d'une passe de tray, pages recollées.
    struct DrainedStoryPages {
        let posts: [APIPost]
        let deletedStoryIds: Set<String>
        /// Le serveur a plafonné ses tombstones : des disparitions manquent, et
        /// elles n'ont AUCUN curseur de reprise.
        let tombstonesTruncated: Bool
        /// La carte de présence relevée au DÉPART de la passe (#14023), et la carte elle-même.
        let presenceMark: [String: UserPresence]
        let presence: ServedPresenceReconciling

        /// Les groupes de la passe, rendus tels quels après que leur présence servie a remplacé ce que la carte n'a
        /// appris d'aucune source vivante pendant la lecture (`ServedPresenceReconciling`).
        func reconciled(_ groups: [StoryGroup]) -> [StoryGroup] {
            presence.reconcile(withServed: groups, readFrom: presenceMark)
            return groups
        }
    }

    enum StoryTrayPageError: Error {
        /// Une page a répondu `success: false` — indiscernable d'une panne, donc
        /// traitée comme telle plutôt que recollée en silence.
        case unsuccessfulPage
    }

    func drain(updatedSince: Date?) async throws -> DrainedStoryPages {
        let presenceMark = presence.presenceMap
        var posts: [APIPost] = []
        var deletedStoryIds = Set<String>()
        var tombstonesTruncated = false
        var cursor: String?

        for _ in 0..<StoryViewModel.maxTrayPagesPerPass {
            let response = try await storyService.list(
                cursor: cursor,
                limit: StoryViewModel.trayPageLimit,
                updatedSince: updatedSince
            )
            guard response.success else { throw StoryTrayPageError.unsuccessfulPage }

            posts.append(contentsOf: response.data)
            deletedStoryIds.formUnion(response.meta?.deletedStoryIds ?? [])
            // Les tombstones voyagent page par page : la troncature vue sur
            // N'IMPORTE laquelle vaut pour la passe entière.
            tombstonesTruncated = tombstonesTruncated || (response.meta?.deletedStoryIdsTruncated ?? false)

            // Un `nextCursor` vide avec `hasMore: true` serait une page suivante
            // qu'on ne sait pas demander : on s'arrête plutôt que de rejouer la
            // même page indéfiniment.
            guard response.pagination?.hasMore == true,
                  let next = response.pagination?.nextCursor,
                  !next.isEmpty else {
                return DrainedStoryPages(
                    posts: posts,
                    deletedStoryIds: deletedStoryIds,
                    tombstonesTruncated: tombstonesTruncated,
                    presenceMark: presenceMark,
                    presence: presence
                )
            }
            cursor = next
        }

        Logger.messages.error(
            "[StoryVM] Tray drain stopped at the \(StoryViewModel.maxTrayPagesPerPass, privacy: .public)-page cap while the server still announced more"
        )
        return DrainedStoryPages(
            posts: posts,
            deletedStoryIds: deletedStoryIds,
            tombstonesTruncated: tombstonesTruncated,
            presenceMark: presenceMark,
            presence: presence
        )
    }
}
