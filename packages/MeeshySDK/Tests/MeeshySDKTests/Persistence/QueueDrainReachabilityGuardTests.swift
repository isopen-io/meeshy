import XCTest
import GRDB
@testable import MeeshySDK

/// **Aucune file persistante ne doit dépendre d'un front réseau pour se vider.**
///
/// Trois files du SDK survivent à un kill (disque ou GRDB). Si leur SEUL
/// déclencheur de vidage est la transition hors-ligne → en-ligne, un
/// relancement en étant DÉJÀ en ligne ne produit aucun front : la file est
/// rechargée puis dort indéfiniment. C'est ce qui est arrivé deux fois :
///
/// - `SettingsActionQueue` — `.dropFirst()` sur `$isOffline` : les
///   modifications de profil enregistrées hors ligne restaient sur le disque.
///   (Cette file a été réunie dans l'`OfflineQueue` par #24933 ; la LOI, elle,
///   vaut pour toute file persistante, et son corpus se dérive désormais du
///   contenu au lieu d'être écrit à la main.)
/// - `OutboxFlusher` — rendait `nil` quand il se croyait hors ligne, ce qui
///   ANNULAIT le timer de reprise (`schedule(at: nil)`).
///
/// La règle : le front montant est le chemin RAPIDE, jamais le seul.
/// Ces gardes lisent la source, parce que le défaut est une absence — et
/// qu'un test de comportement ne peut pas observer un réveil qui n'arrive
/// jamais sans attendre indéfiniment.
final class QueueDrainReachabilityGuardTests: XCTestCase {

    private var persistenceRoot: URL {
        URL(fileURLWithPath: #filePath)
            .deletingLastPathComponent()   // Persistence
            .deletingLastPathComponent()   // MeeshySDKTests
            .deletingLastPathComponent()   // Tests
            .deletingLastPathComponent()   // MeeshySDK
            .appendingPathComponent("Sources/MeeshySDK/Persistence")
    }

    /// Les fichiers de persistance qui OBSERVENT l'état réseau — DÉRIVÉS, et non
    /// listés (#24933).
    ///
    /// La liste écrite à la main ne nommait qu'un fichier, `SettingsActionQueue`,
    /// parti quand les deux files durables ont été réunies. Une liste de suspects
    /// dont le seul membre a disparu laisse une boucle qui ne tourne sur rien —
    /// et un témoin qui ne garde plus rien reste VERT. Le corpus se dérive donc
    /// du contenu, et sa non-vacuité est elle-même éprouvée.
    private func filesObservingReachability() throws -> [(path: String, code: String)] {
        let walker = try XCTUnwrap(
            FileManager.default.enumerator(at: persistenceRoot, includingPropertiesForKeys: nil)
        )
        var observers: [(path: String, code: String)] = []
        for url in walker.compactMap({ $0 as? URL }) where url.pathExtension == "swift" {
            let code = try String(contentsOf: url, encoding: .utf8)
            guard code.contains("$isOffline") else { continue }
            observers.append((path: url.lastPathComponent, code: code))
        }
        return observers
    }

    /// Le corpus PROUVE qu'il voit quelque chose avant qu'on lise ses silences.
    ///
    /// **Et il faut dire ce qu'il ne prouve pas.** Au 2026-12-19 le corpus compte
    /// UN fichier, et il est exempté : la loi n'a donc, aujourd'hui, de dents que
    /// PROSPECTIVES — elle attrapera la prochaine file qui observe l'état réseau
    /// sans autre chemin de reprise. « Le corpus n'est pas vide » est vrai
    /// pendant que « rien n'est effectivement vérifié » l'est aussi, et c'est
    /// exactement la forme de confort que la leçon du jour décrit
    /// (`tasks/lessons/2026-12-19-un-script-qui-sort-0-en-annoncant-une-baisse-est-juge-rouge-par-son-temoin.md`).
    /// Écrit ici plutôt que tu, pour qu'un lecteur ne prenne pas ce vert pour
    /// une mesure. Ce témoin ne juge QUE la non-vacuité du corpus — il ne compte
    /// pas les fichiers réellement soumis à la loi, et une assertion qui
    /// prétendrait le faire serait une tautologie.
    func test_theReachabilityCorpusIsNotVacuous() throws {
        let corpus = try filesObservingReachability()
        XCTAssertFalse(
            corpus.isEmpty,
            "aucun fichier de persistance n'observe `$isOffline` : le balayage ne lit plus les arbres "
            + "qu'il croit lire, et tous ses silences sont faux"
        )
    }

    /// **Les files dont le front n'est PAS le seul chemin** — chacune nommant
    /// le sien.
    ///
    /// La loi est « le front montant est le chemin RAPIDE, **jamais le seul** ».
    /// Un balayage qui refuse tout `dropFirst()` dit donc quelque chose de plus
    /// STRICT qu'elle : il refuse le chemin rapide même là où l'autre existe.
    /// L'ancienne liste de suspects écrite à la main n'avait pas ce défaut par
    /// vertu — elle ne nommait qu'un fichier, celui qui n'avait effectivement
    /// aucun autre chemin. En dérivant le corpus (#24933), le témoin a gagné de
    /// ne plus pouvoir devenir vide, et perdu cette distinction : il faut la lui
    /// rendre explicitement.
    ///
    /// Une entrée se VÉRIFIE : si le fichier cesse d'écarter la valeur
    /// courante, l'exemption est périmée et rougit — une exemption gardée « au
    /// cas où » ferait de cette carte une liste d'autorisations.
    private static let restartedWithoutAFront: [String: String] = [
        "OutboxDrainTriggers.swift":
            "l'outbox se draine À CHAQUE démarrage à froid, sans aucun front : "
            + "`MeeshyApp.drainOutboxAtBoot` appelle `OfflineQueue.bootRecovery()` puis "
            + "`OutboxFlusher.flush()` inconditionnellement, et arme `OutboxRetryScheduler`. "
            + "Ses deux observateurs (socket et réseau) ne sont que les chemins RAPIDES.",
    ]

    /// `.dropFirst()` sur un flux d'état réseau écarte la valeur COURANTE : la
    /// file ne réagit plus qu'aux fronts. Sur une file persistante dont c'est le
    /// SEUL déclencheur, c'est la garantie de ne jamais repartir après un
    /// relancement en ligne.
    func test_persistentQueues_doNotDropTheCurrentNetworkState() throws {
        for file in try filesObservingReachability() {
            guard Self.restartedWithoutAFront[file.path] == nil else { continue }
            guard let range = file.code.range(of: "$isOffline") else { continue }
            let end = file.code.index(range.upperBound, offsetBy: 260, limitedBy: file.code.endIndex) ?? file.code.endIndex
            let chain = String(file.code[range.upperBound ..< end])

            XCTAssertFalse(
                chain.contains("dropFirst"),
                "\(file.path) écarte la valeur courante de `$isOffline` avec `dropFirst()`. " +
                "Sa file survit à un kill : relancée alors que l'appareil est déjà " +
                "en ligne, aucun front ne viendra jamais et elle ne se videra pas. " +
                "Si elle repart par un AUTRE chemin, l'inscrire dans `restartedWithoutAFront` " +
                "en nommant ce chemin."
            )
        }
    }

    /// Une exemption PÉRIMÉE rougit : son fichier doit encore être dans le
    /// corpus, et y écarter la valeur courante. Sinon la carte ne dit plus
    /// « repart autrement » mais « je l'affirme ».
    func test_everyDeclaredExemptionIsStillOneThatDropsTheCurrentState() throws {
        let corpus = try filesObservingReachability()

        for (path, reason) in Self.restartedWithoutAFront {
            XCTAssertFalse(reason.isEmpty, "l'exemption de \(path) n'a aucune raison écrite")

            guard let file = corpus.first(where: { $0.path == path }) else {
                return XCTFail("\(path) n'observe plus l'état réseau : son exemption est périmée")
            }
            let range = try XCTUnwrap(file.code.range(of: "$isOffline"))
            let end = file.code.index(range.upperBound, offsetBy: 260, limitedBy: file.code.endIndex) ?? file.code.endIndex
            XCTAssertTrue(
                file.code[range.upperBound ..< end].contains("dropFirst"),
                "\(path) n'écarte plus la valeur courante : retirer son exemption, "
                + "sans quoi un retour en arrière y passerait inaperçu"
            )
        }
    }

    /// Court-circuiter le dispatch hors ligne est correct ; rendre `nil` ne
    /// l'est pas, car `OutboxRetryScheduler.schedule(at: nil)` annule le timer.
    func test_outboxFlusher_armsARetryWhenGatedOffline() async throws {
        let flusher = OutboxFlusher(
            pool: try makePool(),
            dispatcher: NoopDispatcher(),
            isNetworkReachable: { false }
        )
        // File vide : rien à reprendre, donc pas de réveil inutile.
        let empty = await flusher.flush()
        XCTAssertNil(empty)

        XCTAssertGreaterThan(
            OutboxFlusher.offlineRetrySeconds, 0,
            "Le filet de reprise doit exister : un moniteur réseau qui se trompe " +
            "doit coûter un retard, pas une file bloquée pour la session."
        )
    }

    private func makePool() throws -> any DatabaseWriter {
        let pool = try DatabaseQueue()
        try MessageDatabaseMigrations.runAll(on: pool)
        return pool
    }
}

private struct NoopDispatcher: OutboxDispatching {
    func dispatch(_ record: OutboxRecord) async throws {}
}
