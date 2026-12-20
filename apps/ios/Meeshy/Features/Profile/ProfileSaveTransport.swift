import Foundation
import MeeshySDK
import os

/// **Le SITE UNIQUE par lequel une édition de profil entre dans la file
/// durable** (#24933).
///
/// Deux files tenaient la même promesse : l'`OfflineQueue` typée, qui porte la
/// pastille de synchro, un budget de rejeu, la coalescence et la rétention —
/// et `SettingsActionQueue`, qui n'avait rien de tout cela et persistait une
/// adresse en chaîne. Cette dernière est partie ; son unique enfileur de
/// production (`ProfileView+Persistence.queueOfflineSave`) passe par ici.
///
/// Pourquoi un type plutôt qu'un appel sur place : l'enfilage a DEUX appelants
/// — l'enregistrement hors ligne, et la traduction des lignes gravées par les
/// versions antérieures au démarrage (`SettingsQueueMigration`). Deux appels
/// écrits côte à côte divergeraient au premier champ ajouté ; un site unique,
/// non.
///
/// Côté APP et non SDK : il compose un geste produit (encoder la requête d'une
/// vue, la remettre à la file nommée du produit) à partir de blocs du SDK —
/// même grain que `CommentDeletionTransport` (#24930).
nonisolated struct ProfileSaveTransport {

    /// La couture : ce qui remet la charge à la file. Injectée pour qu'un
    /// témoin éprouve la composition sans base SQLite.
    ///
    /// `@concurrent` est OBLIGATOIRE (#8182) : sous
    /// `NonisolatedNonsendingByDefault`, un typealias de fonction `async` sans
    /// isolement écrit devient `nonisolated(nonsending)`, et la première
    /// demande de métadonnées de ce type saute à 0 sur iOS 16 et 17, dont le
    /// runtime n'a pas `_swift_getExtendedFunctionTypeMetadata`. La fermeture
    /// est `@Sendable` dans un type `nonisolated`, donc `@concurrent` est aussi
    /// l'isolement JUSTE, pas seulement celui qui compile.
    typealias Enqueue = @concurrent @Sendable (UpdateProfilePayload) async throws -> Void

    private let enqueue: Enqueue
    private let logger: Logger

    init(
        enqueue: @escaping Enqueue = { payload in
            _ = try await OfflineQueue.shared.enqueue(.updateProfile, payload: payload)
        },
        logger: Logger = Logger.settings
    ) {
        self.enqueue = enqueue
        self.logger = logger
    }

    /// La charge d'une édition — le corps de `PATCH /users/me` en OCTETS, tel
    /// que la vue l'a composé, champs intacts omis.
    ///
    /// Jette si l'encodage échoue : rien n'est alors enfilé, et l'appelant doit
    /// défaire son optimiste plutôt que de laisser un mensonge à l'écran.
    static func payload(for request: UpdateProfileRequest) throws -> UpdateProfilePayload {
        UpdateProfilePayload(
            clientMutationId: ClientMutationId.generate(),
            fields: try JSONEncoder().encode(request)
        )
    }

    /// `true` = la file a pris la charge et la rejouera. `false` = elle a
    /// refusé, et c'est le SEUL cas où l'appelant doit revenir en arrière.
    @discardableResult
    func queue(_ request: UpdateProfileRequest) async -> Bool {
        do {
            let payload = try Self.payload(for: request)
            return await queue(payload)
        } catch {
            logger.error("Édition de profil non encodable, rien n'est enfilé : \(error.localizedDescription, privacy: .public)")
            return false
        }
    }

    @discardableResult
    func queue(_ payload: UpdateProfilePayload) async -> Bool {
        do {
            try await enqueue(payload)
            return true
        } catch {
            logger.error("Édition de profil refusée par la file : \(error.localizedDescription, privacy: .public)")
            return false
        }
    }
}
