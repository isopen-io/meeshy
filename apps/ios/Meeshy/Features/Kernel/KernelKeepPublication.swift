import Foundation
import MeeshySDK

/// **Ce qu'une publication offre au Kernel** (G4, #22451) — ses médias
/// gardables, et le média que l'hôte AFFICHE quand il le sait. Une publication
/// à plusieurs médias dont l'hôte connaît le média affiché demande d'abord
/// « toute la publication ou ce média » ; le texte n'est jamais gardé, les
/// médias se rangent par type.
struct PublicationKernelKeep: Equatable, Identifiable {
    enum Choice: Equatable {
        case whole
        case shown
    }

    let postId: String
    let whole: [PostSaveMedia]
    let shown: PostSaveMedia?
    var provenance: KernelProvenance?

    var id: String { postId }

    /// La place du média affiché parmi les médias de la publication, comptée depuis 1.
    var shownPosition: Int? {
        shown.flatMap { whole.firstIndex(of: $0) }.map { $0 + 1 }
    }

    var asksFirst: Bool { whole.count > 1 && shown != nil }

    func requests(for choice: Choice) -> [MediaSaveRequest] {
        let medias: [PostSaveMedia] = switch choice {
        case .whole: whole
        case .shown: shown.map { [$0] } ?? []
        }
        return medias.map { $0.request.from(provenance?.author, at: provenance?.date) }
    }

    /// Par le même portillon que « Sauvegarder ». Une publication COMPOSÉE
    /// (scène, effets) ne livre ses fichiers bruts qu'à l'auteur de l'ŒUVRE :
    /// dans une scène, recadrage et coupe ne sont que des bornes
    /// (`StoryMediaObject.crop`, `sourceStart`), et le fichier servi est la
    /// source ENTIÈRE — ce que l'auteur a masqué y est. Un repartage n'en est
    /// que l'enveloppe, même quand il porte sa propre copie des médias et de la
    /// scène. « Ce média » n'existe que si l'hôte dit lequel il montre.
    static func resolve(for post: FeedPost, mayLeave: Bool, viewerId: String?,
                        shownMediaId: String? = nil) -> PublicationKernelKeep? {
        guard mayLeave, post.mayLeaveRawToKernel(viewerId: viewerId) else { return nil }
        let author = post.kernelWorkAuthorUsername
        let medias = post.reelDisplayMedia.compactMap { media -> (FeedMedia, PostSaveMedia)? in
            guard let url = media.url, !url.isEmpty else { return nil }
            return (media, PostSaveMedia(kind: media.type.attachmentKind, url: url, fileName: media.fileName, authorUsername: author))
        }
        guard !medias.isEmpty else { return nil }
        let shown = medias.count == 1 ? medias.first?.1 : medias.first(where: { $0.0.id == shownMediaId })?.1
        return PublicationKernelKeep(postId: post.id, whole: medias.map(\.1), shown: shown, provenance: post.kernelProvenance)
    }
}

extension PublicationKernelKeep {
    /// **Une scène de l'onglet Meeshy** (K4 · D, #22451) : mes stories, réels et
    /// publications, servis par `/me/media-library` — j'en suis l'auteur, sauf
    /// la COPIE d'une story d'un autre, que la passerelle marque et qui
    /// n'entre pas au Kernel. Le média touché est « ce média » ; chacun se
    /// range selon son type.
    static func scene(_ section: MeeshySpaceSection, shown: KernelService.SceneMedia,
                      authorUsername: String?) -> PublicationKernelKeep? {
        guard !section.items.isEmpty, !section.items.contains(where: \.origin.copiesAnotherOnesWork) else { return nil }
        let medias = section.items.map { media in
            (media.id, PostSaveMedia(kind: AttachmentKind(mimeType: media.mimeType), url: media.fileUrl,
                                     fileName: media.originalName, authorUsername: authorUsername))
        }
        return PublicationKernelKeep(postId: section.id, whole: medias.map(\.1),
                                     shown: medias.first(where: { $0.0 == shown.id })?.1)
    }

    /// Les scènes qu'un appui long offre au Kernel, par publication : calculé à
    /// chaque réponse, jamais pendant le rendu d'une tuile.
    static func keepableScenes(_ months: [MeeshySpaceMonth]) -> [String: MeeshySpaceSection] {
        let keepable = months.flatMap(\.sections).filter { section in
            !section.items.isEmpty && !section.items.contains(where: \.origin.copiesAnotherOnesWork)
        }
        return Dictionary(keepable.map { ($0.id, $0) }, uniquingKeysWith: { first, _ in first })
    }
}

nonisolated extension FeedPost {
    /// **Les fichiers bruts de cette publication peuvent-ils entrer dans le
    /// Kernel de ce spectateur ?** Oui quand la publication est PROUVÉE simple
    /// (médias sans scène), ou quand le spectateur est l'auteur de l'œuvre.
    /// Tout doute ferme : une scène illisible par ce client, une source de
    /// repartage retirée ou un auteur d'œuvre inconnu.
    func mayLeaveRawToKernel(viewerId: String?) -> Bool {
        guard !isProvablyPlainForKernel else { return true }
        guard let viewerId, !viewerId.isEmpty, let owner = kernelWorkAuthorId else { return false }
        return owner == viewerId
    }

    /// L'auteur des FICHIERS que la publication montre. `nil` quand on ne peut
    /// pas le dire — source retirée, ou source elle-même repartagée d'une
    /// œuvre que ce client ne voit pas. Un repartage qui porte des médias à lui
    /// (composeur de republication, copie d'une source éphémère) montre les
    /// fichiers de l'enveloppe à côté de l'œuvre de la source : deux auteurs
    /// sont en jeu, et seul un auteur unique ouvre l'entrée. Le critère est
    /// celui des fichiers, jamais `isQuote` : `POST /posts` ne l'écrit pas.
    /// Une COPIE d'une source éphémère n'a pas d'auteur d'œuvre connu, même
    /// détachée de sa source (`copiesEphemeralSource`), ni le repartage d'une copie.
    var kernelWorkAuthorId: String? {
        guard !isRepostSourceUnavailable, !copiesEphemeralSource else { return nil }
        guard let repost else { return authorId }
        guard repost.originalRepostOfId == nil, !repost.copiesEphemeralSource else { return nil }
        guard showsTheRepostFiles else { return authorId == repost.authorId ? authorId : nil }
        return repost.authorId
    }

    /// Le nom sous lequel les fichiers se rangent : celui de leur auteur, par
    /// le même critère que le filigrane de « Sauvegarder ».
    var kernelWorkAuthorUsername: String? {
        showsTheRepostFiles ? repost?.authorUsername : authorUsername
    }

    /// Le nom qu'on affiche, et la date, de la publication dont les fichiers sont montrés.
    var kernelProvenance: KernelProvenance {
        guard showsTheRepostFiles, let repost else { return KernelProvenance(author: author, date: timestamp) }
        return KernelProvenance(author: repost.author, date: repost.timestamp)
    }

    /// La preuve POSITIVE qu'aucune scène ne se cache dans la publication ni
    /// dans sa source : pas d'effets, aucun effet servi que ce client n'a su
    /// lire, pas une story — l'absence d'un champ ne prouve rien d'autre. Une
    /// copie d'une source éphémère n'en donne aucune : ce qu'elle recopie,
    /// seule sa source le disait.
    private var isProvablyPlainForKernel: Bool {
        guard !isRepostSourceUnavailable, !copiesEphemeralSource, storyEffects == nil, !storyEffectsUndecodable,
              !Self.isScene(type: type) else { return false }
        guard let repost else { return true }
        return !repost.copiesEphemeralSource && repost.storyEffects == nil && !repost.storyEffectsUndecodable && !Self.isScene(type: repost.type)
    }

    private static func isScene(type: String?) -> Bool {
        ["STORY", "STATUS"].contains((type ?? "").uppercased())
    }
}

/// **Une story se garde par ses médias** (G4) — son texte et ses effets
/// restent sur le serveur. Une story est une scène : ses médias portent
/// recadrage et coupe en bornes, la source entière part. Seul son auteur la
/// garde, lue sur le groupe qui la porte ; une story repartagée se range dans
/// le groupe de celui qui repartage mais montre les médias de la SOURCE, elle
/// ne se garde donc jamais — pas plus que la copie d'une story d'un autre,
/// même détachée de sa source. Celle d'un autre se garde RENDUE, si son auteur le permet (`offer`, #22821).
enum StoryKernelKeep {
    static func requests(for story: StoryItem, in group: StoryGroup?, viewerId: String?) -> [MediaSaveRequest] {
        guard let group, let viewerId, !viewerId.isEmpty, group.id == viewerId,
              story.repostOfId == nil, story.originalRepostOfId == nil,
              story.copiesEphemeralSource != true else { return [] }
        return story.media.compactMap { media in
            guard let url = media.url, !url.isEmpty else { return nil }
            return PostSaveMedia(kind: media.type.attachmentKind, url: url, fileName: media.fileName,
                                 authorUsername: group.username).request.from(group.username, at: story.createdAt)
        }
    }
}

/// **La boucle de « Chiffrer et garder »** : reprend au premier média non
/// gardé et s'arrête au premier refus. Rend combien sont gardés — un nouvel
/// essai repart de là, il ne double rien.
@MainActor
enum KernelKeepRun {
    static func resume(_ items: [KernelIncoming], from kept: Int,
                       add: (KernelIncoming) async -> Bool) async -> Int {
        var kept = kept
        while kept < items.count {
            guard await add(items[kept]) else { return kept }
            kept += 1
        }
        return kept
    }
}

nonisolated extension [KernelIncoming] {
    var shares: Set<String> { Set(compactMap(\.sharedPiece?.shareId)) }
}

/// Ce que la feuille G6 reçoit : un ou plusieurs médias, en mémoire, ou un message entier (#26055).
struct KernelKeepBatch: Identifiable {
    let id = UUID()
    var items: [KernelIncoming]
    var message: KernelKeptParcel?
    /// Un second essai : ce lot a déjà été coupé une fois.
    var isRetry = false
    /// Le compte du GESTE : aucun autre ne reçoit ce lot, même après un rendu ou un téléchargement (#22821).
    let owner: String?

    /// Les dossiers que ce lot remplit ; un message entier va au sien.
    var folders: Set<String> { message == nil ? Set(items.map(\.category.rawValue)) : [KernelKept.folder] }

    /// Les partages d'une autre app dont ce lot tient des pièces.
    var shares: Set<String> { items.shares }

    init(items: [KernelIncoming], message: KernelKeptParcel? = nil, isRetry: Bool = false, owner: String?) {
        self.items = KernelIncomingName.distinct(items)
        self.message = message
        self.isRetry = isRetry
        self.owner = owner
    }
}

extension KernelKeepCopy {
    static var choiceTitle: String {
        String(localized: "kernel.keep.choice.title", defaultValue: "Ajouter quoi au Kernel ?")
    }

    static func wholePublication(count: Int) -> String {
        String(localized: "kernel.keep.choice.whole", defaultValue: "La publication · ses \(count) médias")
    }

    static func shownMedia(position: Int, of count: Int) -> String {
        String(localized: "kernel.keep.choice.shown", defaultValue: "Ce média · \(position) sur \(count)")
    }

    static func kept(count: Int) -> String {
        String(localized: "kernel.keep.done.many", defaultValue: "\(count) médias gardés dans le Kernel")
    }

    static func mediaCount(_ count: Int) -> String {
        String(localized: "kernel.keep.mediaCount", defaultValue: "\(count) médias")
    }

    /// L'échec d'un lot dit aussi ce qui est déjà gardé.
    static func failure(_ message: String, kept: Int, of total: Int) -> String {
        guard kept > 0 else { return message }
        return message + "\n" + String(localized: "kernel.keep.partial", defaultValue: "\(kept) sur \(total) déjà gardés")
    }

    /// Un seul message pour un lot mêlé : ce qui est refusé d'abord, que la seconde ligne ne le coupe jamais.
    static func saying(_ refusal: String?, before message: String) -> String {
        refusal.map { $0 + "\n" + message } ?? message
    }

    /// Ce qui arrête une garde sans erreur du coffre : on est SORTI du Kernel
    /// (arrière-plan, verrouillage). Tout autre refus pose `lastError` ; son
    /// absence ne dit donc jamais « indisponible ».
    static var interrupted: String {
        String(localized: "kernel.keep.interrupted", defaultValue: "Garde interrompue : tu es sorti du Kernel.")
    }

    /// La validation est partie, sa réponse s'est perdue : le même média repart sans se doubler.
    static var maybeKept: String {
        String(localized: "kernel.keep.maybeKept", defaultValue: "Média peut-être déjà gardé. Touche Réessayer : il ne sera pas gardé deux fois.")
    }

    static var unconfirmed: String {
        String(localized: "kernel.keep.unconfirmed", defaultValue: "Impossible de vérifier si le média est gardé. Regarde dans ton Kernel.")
    }

    /// Sous la phrase du code, la fois où il sert à ne plus le demander.
    static var codeOnce: String {
        String(localized: "kernel.keep.codeOnce", defaultValue: "Une fois sur cet appareil, puis plus pour ajouter.")
    }

    static func reason(lastError: String?) -> String {
        lastError ?? interrupted
    }
}
