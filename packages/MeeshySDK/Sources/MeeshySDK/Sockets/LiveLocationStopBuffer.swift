import Foundation

/// L'arrêt d'un partage de position en direct que la socket n'a pas pu porter (#23950).
///
/// Jumelle de `PendingTranslationRequest`, et elle n'en est PAS une copie : les deux
/// familles retiennent pour des raisons opposées, et la différence décide de tout le
/// reste de ce fichier.
///
/// | | ce qu'on retient | pourquoi |
/// |---|---|---|
/// | traduction | TOUJOURS, connecté compris | le résultat arrive par une diffusion SANS accusé ; une coupure dans la fenêtre Whisper/NLLB le perd |
/// | arrêt | seulement HORS LIGNE | un arrêt parti sur une socket connectée a été APPLIQUÉ ; le rejouer éteindrait un partage ultérieur |
struct PendingLiveLocationStop: Equatable, Sendable {
    let conversationId: String
    let queuedAt: Date
}

/// La file de sortie des arrêts, **bornée par deux mesures de la PASSERELLE**, jamais
/// par des chiffres ronds :
///
/// - **le plafond** vient du seau `LOCATION_LIVE_STOP` (10 par minute et par compte,
///   `services/gateway/src/utils/socket-rate-limiter.ts`). Le drain part en rafale à
///   la reconnexion : au-delà de dix, la passerelle refuserait les suivants EN SILENCE
///   (ce verbe n'a pas de callback). Retenir plus que ce que le serveur accepte
///   n'ajouterait pas un arrêt délivré, seulement une illusion de file.
/// - **la durée de vie** vient du terme maximal d'une session
///   (`durationMinutes ≤ 480`, `LocationHandler.ts`). Passé huit heures, l'arrêt ne
///   peut plus concerner aucune session vivante : la minuterie du serveur l'a déjà
///   éteinte et diffusée.
///
/// **Il n'y a pas de règle « un démarrage retire l'arrêt dû », et c'est délibéré.**
/// Le drain est SYNCHRONE dans `handleTransportConnected`, avant tout signal de
/// reconnexion rendu à l'app (`didReconnect` part dans un `Task { @MainActor }`), et
/// un démarrage émis hors ligne n'ouvre aucune session. Aucun ordre atteignable ne
/// laisse donc un arrêt retenu survivre à un démarrage connecté. La question de
/// l'ORDRE entre un arrêt et un démarrage émis à la suite est #23880 ; lui poser ici
/// une seconde réponse en ferait deux à tenir d'accord.
struct LiveLocationStopBuffer: Sendable {
    /// Dérivé de `SOCKET_RATE_LIMITS.LOCATION_LIVE_STOP.maxRequests` (10 / minute).
    static let maxSize = 10
    /// Dérivé du terme maximal d'une session : `durationMinutes ≤ 480`.
    static let timeToLive: TimeInterval = 480 * 60

    private(set) var pending: [PendingLiveLocationStop] = []

    /// CET appareil doit encore dire l'arrêt de `conversationId`. Idempotent : un
    /// second appui rafraîchit l'horodatage au lieu d'enfiler un doublon — la
    /// passerelle ne porte qu'UNE session par (conversation, compte), donc deux
    /// arrêts pour la même conversation ne disent qu'une chose.
    mutating func enqueue(_ stop: PendingLiveLocationStop) {
        pending.removeAll { $0.conversationId == stop.conversationId }
        pending.append(stop)
        if pending.count > Self.maxSize {
            pending.removeFirst(pending.count - Self.maxSize)
        }
    }

    /// Vide la file et rend les arrêts qui peuvent encore concerner une session
    /// vivante. **Vider est la moitié qui compte** : c'est elle qui garantit
    /// qu'un arrêt part une fois, et une seule, quelles que soient les
    /// reconnexions suivantes.
    mutating func drainFresh(now: Date) -> [PendingLiveLocationStop] {
        guard !pending.isEmpty else { return [] }
        let cutoff = now.addingTimeInterval(-Self.timeToLive)
        let toReplay = pending.filter { $0.queuedAt >= cutoff }
        pending.removeAll()
        return toReplay
    }
}
