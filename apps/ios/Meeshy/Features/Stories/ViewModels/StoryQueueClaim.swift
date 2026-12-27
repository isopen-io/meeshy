import MeeshySDK

/// **La revendication d'un item de la file de publication** (E5) : la seule barrière contre une story publiée deux fois,
/// par l'écran et par le balayage de fond.
///
/// Prise au write-ahead, CONSERVÉE à l'échec dès qu'une slide est commise. Un nouvel essai ne re-revendique que s'il l'a
/// rendue : sinon la file refuserait sa PROPRE revendication, et la ligne resterait hors de portée du drain comme du
/// geste « Réessayer ».
struct StoryQueueClaim {
    private(set) var isHeld = false
    private var release: Task<Void, Never>?

    init(isHeld: Bool = false) {
        self.isHeld = isHeld
    }

    init(releasing release: Task<Void, Never>) {
        self.release = release
    }

    /// Rend l'item à la file. Le drapeau tombe tout de suite ; l'acteur de la file l'apprend un instant plus tard.
    static func released(_ queueId: String) -> StoryQueueClaim {
        StoryQueueClaim(releasing: Task.detached { await StoryPublishQueue.shared.clearInFlight(queueId) })
    }

    /// Re-revendication ATOMIQUE, `nil` si le drain de fond tient l'item. Elle attend d'abord que la file ait appris
    /// notre propre relâchement : plus rapide que lui, « Réessayer » se voyait refuser ce qu'il venait de rendre (#5020).
    func reclaimed(_ queueId: String) async -> StoryQueueClaim? {
        await release?.value
        return await StoryPublishQueue.shared.markInFlight(queueId) ? StoryQueueClaim(isHeld: true) : nil
    }
}
