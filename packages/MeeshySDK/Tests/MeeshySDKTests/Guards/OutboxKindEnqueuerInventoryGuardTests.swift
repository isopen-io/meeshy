import XCTest
@testable import MeeshySDK

/// **Un genre d'outbox déclaré a un enfileur de PRODUCTION, ou son absence est
/// DÉCLARÉE** (#24895) — la règle 8 des effets de message (`apps/ios/CLAUDE.md`,
/// « un effet déclaré doit être MONTÉ ») portée à la file durable, et portée à
/// la CLASSE entière.
///
/// #24817 a trouvé `.toggleLikeComment` déclaré, doté d'un payload, d'un
/// dispatcher et de deux témoins, et **enfilé par personne** : hors ligne, la
/// réaction d'un commentaire était perdue, et rien ne rougissait.
///
/// > Un genre sans enfileur est indiscernable d'un genre enfilé : les deux
/// > compilent, les deux ont des témoins, et seul le second fait quelque
/// > chose.
///
/// ## Pourquoi le balayage part de l'ÉNUMÉRATION
///
/// Un `grep` de `enqueue(` ne rend que les genres DÉJÀ enfilés : son corpus est
/// l'ensemble des réponses, donc il ne peut pas dire qu'il en manque une. Partir
/// de `OutboxKind.allCases` inverse la charge — un cas neuf doit se faire voir
/// du balayage ou se déclarer, et il ne peut plus naître en silence.
///
/// ## Pourquoi DEUX inventaires et non un
///
/// « Pas d'enfileur » et « enfilé ailleurs » ne sont pas la même phrase. Sept
/// genres entrent par un chemin DÉDIÉ — les `enqueue*` de message, une autre
/// file durable — et ceux-là ne sont pas en défaut. Les confondre avec les
/// orphelins transformerait une dette en autorisation : un inventaire unique
/// dirait « connu », là où il faut dire « servi » ou « à trancher ».
/// Motif `DELIBERATELY_WIDE` / `MEASURED_NOT_INSTRUCTED`
/// (`services/gateway/CLAUDE.md`).
///
/// Et le premier inventaire se VÉRIFIE au lieu de se croire : chaque entrée
/// nomme le symbole de son chemin, dont le balayage exige un appelant de
/// production. Une entrée qui se contenterait d'affirmer serait une
/// autorisation déguisée.
final class OutboxKindEnqueuerInventoryGuardTests: XCTestCase {

    // MARK: - Inventaire 1 — un AUTRE chemin enfile ce genre

    private struct DedicatedPath {
        /// Le symbole dont un appelant de production est EXIGÉ.
        let symbol: String
        let reason: String
    }

    private static let enqueuedByADedicatedPath: [OutboxKind: DedicatedPath] = [
        .sendMessage: DedicatedPath(
            symbol: "OfflineQueueItem(",
            reason: "un envoi entre par `OfflineQueue.enqueue(_ item: OfflineQueueItem)` et ses variantes média (`enqueueAudio`, `enqueueMedia`, `enqueuePostMedia`), qui portent les identifiants d'attachments téléversés — le `enqueue(_:payload:)` générique ne saurait pas les reprendre au rejeu"
        ),
        .sendReaction: DedicatedPath(
            symbol: "enqueueReaction(",
            reason: "`OfflineQueue.enqueueReaction` coalesce la réaction par message et par emoji avant d'écrire la ligne ; le chemin générique écraserait la réaction d'un autre emoji sur le même message"
        ),
        .editMessage: DedicatedPath(
            symbol: "enqueueEdit(",
            reason: "`OfflineQueue.enqueueEdit` réconcilie l'édition avec une ligne `.sendMessage` encore en vol (éditer un message pas encore parti réécrit la ligne d'envoi, il n'enfile pas une édition qui rejouera 404)"
        ),
        .deleteMessage: DedicatedPath(
            symbol: "enqueueDelete(",
            reason: "`OfflineQueue.enqueueDelete` annule les lignes `.sendMessage`, `.editMessage` et `.sendReaction` du même message au lieu d'empiler une suppression derrière elles"
        ),
        .createComment: DedicatedPath(
            symbol: "enqueueComment(",
            reason: "`OfflineQueue.enqueueComment` rend l'identifiant d'outbox à l'appelant pour qu'il y rattache les médias du commentaire (`enqueueCommentMedia`) — le chemin générique ne rend rien"
        ),
        .updateProfile: DedicatedPath(
            symbol: "SettingsActionQueue.shared.enqueue",
            reason: "une édition de profil hors ligne entre dans une AUTRE file durable (`SettingsActionQueue`, qui persiste l'adresse et le verbe), posée par `ProfileView+Persistence.queueOfflineSave` — le geste n'est pas perdu, mais deux files durables tiennent la même promesse, et les réunir est une dette de maintenabilité, pas un trou hors ligne"
        ),
        .publishStory: DedicatedPath(
            symbol: "StoryPublishQueue.shared",
            reason: "publier une story passe par `StoryPublishQueue`, qui garde l'instantané des diapos dans son propre fichier JSON ; la branche `.publishStory` du dispatcher le DÉCLARE et lève un 501 sur une ligne qui y atterrirait. La fusion des deux magasins est le Tier C, annoncée par le doc-comment du genre"
        ),
    ]

    // MARK: - Inventaire 2 — aucun enfileur, et c'est une dette

    private struct Orphan {
        let issue: Int
        let reason: String
    }

    private static let noProductionEnqueuer: [OutboxKind: Orphan] = [
        .deleteComment: Orphan(
            issue: 24930,
            reason: "les quatre sites qui suppriment un commentaire appellent `PostService.deleteComment` en direct ; hors ligne l'optimiste est rendu et le geste est PERDU — le même défaut que #24817 a fermé pour la réaction, un cran plus haut dans le même écran"
        ),
        .createConversation: Orphan(
            issue: 24931,
            reason: "`NewConversationViewModel` DÉCLARE le choix sur place : l'écran a besoin de la `MeeshyConversation` créée SYNCHRONEMENT pour y naviguer, et le dispatcher jette le corps de la réponse. La raison est juste ; le genre reste à retirer avec sa migration"
        ),
        .repostStory: Orphan(
            issue: 24932,
            reason: "`RepostStoryPayload` porte un `targetConversationId` qu'aucune cible ne produit (`StoryRepostDestination` n'a que `.story`, `.post`, `.reel`) ; les trois gestes voisins sont servis par `.repostPost`, `StoryPublishQueue` et `.sendMessage`. La branche du dispatcher lève un 501 en disant « a programming error »"
        ),
    ]

    // MARK: - Totalité

    /// Chaque genre est VU par le balayage, ou DÉCLARÉ dans exactement un des
    /// deux inventaires. C'est la propriété qui rougit sous la mutation qui
    /// retire l'enfileur d'un genre enfilé — et sous l'ajout d'un genre neuf
    /// que personne n'enfile.
    func test_everyKindIsSweptOrDeclaredInExactlyOneInventory() throws {
        let sweep = try OutboxEnqueuerSweep()

        for kind in OutboxKind.allCases {
            let hosts = try sweep.productionEnqueuers(of: kind.rawValue)
            let dedicated = Self.enqueuedByADedicatedPath[kind]
            let orphan = Self.noProductionEnqueuer[kind]

            XCTAssertFalse(
                dedicated != nil && orphan != nil,
                "`.\(kind.rawValue)` est déclaré dans les DEUX inventaires : « pas d'enfileur » et « enfilé ailleurs » ne sont pas la même phrase"
            )

            if hosts.isEmpty {
                XCTAssertTrue(
                    dedicated != nil || orphan != nil,
                    """
                    `.\(kind.rawValue)` est déclaré et AUCUN site de production ne l'enfile — \
                    hors ligne, le geste qu'il porte est perdu, et rien d'autre ne rougit. \
                    Soit un site l'enfile, soit l'inventaire dit pourquoi : un chemin dédié \
                    (`enqueuedByADedicatedPath`, avec le symbole dont un appelant est exigé) \
                    ou une dette assumée (`noProductionEnqueuer`, avec son issue).
                    """
                )
            } else {
                XCTAssertNil(
                    orphan,
                    "`.\(kind.rawValue)` est déclaré orphelin alors que le balayage le trouve enfilé par \(hosts.sorted()) — l'inventaire est PÉRIMÉ, et une dette soldée qui reste écrite fait manquer la suivante"
                )
            }
        }
    }

    // MARK: - L'inventaire 1 se vérifie

    /// Un chemin dédié se PROUVE : son symbole a au moins un appelant de
    /// production. Sans cela, l'inventaire ne dirait pas « servi ailleurs »
    /// mais « je l'affirme », et il n'y aurait aucune différence observable
    /// avec un orphelin non déclaré.
    func test_everyDedicatedPathHasAProductionCaller() throws {
        let sweep = try OutboxEnqueuerSweep()

        for (kind, path) in Self.enqueuedByADedicatedPath {
            XCTAssertFalse(
                path.reason.isEmpty,
                "l'entrée `.\(kind.rawValue)` de l'inventaire des chemins dédiés n'a aucune raison écrite"
            )
            XCTAssertFalse(
                sweep.productionCallers(of: path.symbol).isEmpty,
                """
                `.\(kind.rawValue)` est déclaré « enfilé par \(path.symbol) », et AUCUN site de \
                production n'appelle ce symbole. Le chemin de remplacement a disparu, ou son nom \
                a changé : le genre est redevenu orphelin pendant que l'inventaire dit qu'il est servi.
                """
            )
        }
    }

    // MARK: - L'inventaire 2 se vérifie aussi

    /// Une dette déclarée porte son issue et sa raison, et le balayage confirme
    /// qu'elle est bien une dette. Une entrée qu'on garde « au cas où » ferait
    /// de cet inventaire une liste d'exemptions, qui ne rougit jamais.
    func test_everyDeclaredOrphanIsTrulyWithoutAnEnqueuer() throws {
        let sweep = try OutboxEnqueuerSweep()

        for (kind, orphan) in Self.noProductionEnqueuer {
            XCTAssertFalse(
                orphan.reason.isEmpty,
                "l'entrée `.\(kind.rawValue)` de l'inventaire des orphelins n'a aucune raison écrite"
            )
            XCTAssertGreaterThan(
                orphan.issue,
                0,
                "l'entrée `.\(kind.rawValue)` de l'inventaire des orphelins n'a pas d'issue : une dette sans issue n'existe pas"
            )
            XCTAssertTrue(
                try sweep.productionEnqueuers(of: kind.rawValue).isEmpty,
                "`.\(kind.rawValue)` est enfilé : retirer son entrée de l'inventaire des orphelins et fermer #\(orphan.issue)"
            )
        }
    }

    // MARK: - Non-vacuité

    /// Le balayage PROUVE qu'il voit quelque chose avant qu'on lise ses
    /// silences. Une garde négative dont le corpus est vide reste verte, et
    /// « aucun site » aurait alors la forme d'un verdict
    /// (`scripts/ci/lot-libre.mjs`, même leçon — un relevé partiel ne rend pas
    /// MOINS de résultats, il rend ZÉRO contention).
    func test_theSweepIsNotVacuous() throws {
        let sweep = try OutboxEnqueuerSweep()

        XCTAssertGreaterThan(
            sweep.callerFileCount,
            1_000,
            "le corpus des appelants est maigre (\(sweep.callerFileCount) fichiers) : le balayage ne lit pas les arbres qu'il croit lire, et tous ses silences sont faux"
        )
        XCTAssertFalse(
            try sweep.productionEnqueuers(of: "toggleLikePost").isEmpty,
            "`.toggleLikePost` a cinq enfileurs connus : si le balayage n'en voit aucun, c'est LUI qui est cassé"
        )
        XCTAssertFalse(
            try sweep.productionEnqueuers(of: "blockUser").isEmpty,
            "`.blockUser` n'est enfilé qu'en RELAYANT un paramètre `kind:` (`BlockActionCoordinator.mutate`) : si le balayage ne le voit pas, il a perdu son second signal et déclarerait orphelin tout genre factorisé de la même façon"
        )
    }

    /// Et l'EXCLUSION des implémentations de file retient quelque chose. Sans
    /// cette preuve, le corpus pourrait exclure l'arbre entier sans rien
    /// changer aux verdicts ci-dessus — ils deviendraient tous vrais pour la
    /// mauvaise raison.
    func test_theQueueExclusionActuallyWithholdsWrites() throws {
        let sweep = try OutboxEnqueuerSweep()

        XCTAssertFalse(
            try sweep.queueImplementations(writing: "editMessage").isEmpty,
            "`OfflineQueue+Mutations` écrit `kind: .editMessage` : si l'exclusion n'attrape rien, elle n'exclut rien et la file se compterait elle-même comme son propre appelant"
        )
        XCTAssertTrue(
            try sweep.productionEnqueuers(of: "editMessage").isEmpty,
            "`.editMessage` est vu comme enfilé par un APPELANT alors qu'il n'est écrit que par la file : l'exclusion a été contournée, et l'inventaire des chemins dédiés cesserait de rougir"
        )
    }
}
