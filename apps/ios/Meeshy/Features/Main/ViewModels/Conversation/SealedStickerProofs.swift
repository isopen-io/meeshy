import Combine
import Foundation
import MeeshyE2EE
import MeeshySDK

/// **Le destinataire prouve le sticker scellé, sans jamais faire attendre le fil** (#23431, décision #23141 § 6).
///
/// Un contenu déchiffré qui porte `sticker` ne se rend comme sticker qu'une fois PROUVÉ contre le manifeste de sa
/// version (`SealedStickerProof`) : empreinte du manifeste égale à `stickerRevision`, item existant, `lang` servi,
/// textes lus contre leurs zones, pack gratuit, `alt` réécrit depuis le manifeste. La preuve se fait en deux temps :
///
/// - le manifeste déjà sur l'appareil (cache par empreinte, cache pré-rempli) se lit AVANT la pose du clair, si
///   bien qu'un sticker d'un pack installé — et le mien, que j'ai prouvé pour l'envoyer — se peint d'emblée ;
/// - un manifeste absent se télécharge en arrière-plan ; en attendant, la bulle montre le texte de repli, jamais
///   un indicateur d'attente, et jamais la référence non prouvée.
///
/// Un refus (empreinte altérée, item inconnu, pack payant, version inconnue ou manifeste corrompu) rend le texte de
/// repli sous « Sticker indisponible ». Une panne de TRANSPORT ne juge rien : le verdict reste en attente (le texte de
/// repli), et le téléchargement se rejoue après une pause ou à la relecture suivante du fil. Un emoji et un média de
/// fournisseur se prouvent par leur forme.
/// Une instance par conversation ouverte, tenue par `EndToEndThreadClear`.
final class SealedStickerProofs {
    /// Le verdict de chaque message du fil dont le contenu porte un sticker : la liste reconfigure la cellule
    /// d'un message dont le verdict change.
    @Published private(set) var verdicts: [String: SealedStickerVerdict] = [:]
    /// Les verdicts par affirmation : deux messages qui citent le même sticker se jugent une fois.
    private(set) var known: [SealedStickerClaim: SealedStickerVerdict] = [:]
    private var claims: [String: SealedStickerClaim] = [:]
    private var fetching: Set<SealedStickerClaim> = []
    /// Les affirmations dont le manifeste n'a pas répondu : elles attendent la pause avant un nouvel essai.
    private var resting: Set<SealedStickerClaim> = []
    private let manifests: any StickerPackManifestProviding
    private let prism: @MainActor () -> [String]
    private let retryPause: Duration

    init(manifests: any StickerPackManifestProviding = StickerPackRevisionStore.shared,
         prism: @escaping @MainActor () -> [String] = { ReaderPrism.resolve(for: AuthManager.shared.currentUser) },
         retryPause: Duration = .seconds(60)) {
        self.manifests = manifests
        self.prism = prism
        self.retryPause = retryPause
    }

    // Isolé au MainActor : une deinit isolée tue xctest au démontage hors
    // d'une tâche (iOS 18.4+/26, Swift #85663).
    // Garde : MainActorDeinitSourceGuardTests / check-ios-isolated-deinits.sh.
    nonisolated deinit {}

    /// L'affirmation qu'un contenu déchiffré porte, s'il porte un sticker.
    nonisolated static func claim(of content: E2EEContent) -> SealedStickerClaim? {
        content.sticker.map { SealedStickerClaim(ref: $0, revision: content.stickerRevision) }
    }

    /// Juge les stickers de ces messages : ce que l'appareil sait déjà juger l'est AVANT le retour, le reste part
    /// en arrière-plan. Rend tous les verdicts connus, à poser avec le clair.
    func prove(_ byMessage: [String: SealedStickerClaim]) async -> [SealedStickerClaim: SealedStickerVerdict] {
        guard !byMessage.isEmpty else { return known }
        claims.merge(byMessage) { _, fresh in fresh }
        let prism = prism()
        for claim in Set(byMessage.values) where known[claim] == nil {
            if let verdict = await storedVerdict(of: claim, prism: prism) { known[claim] = verdict }
        }
        publish()
        fetchMissing(prism: prism)
        return known
    }

    /// Le verdict sans réseau, ou `nil` si le manifeste de la version citée n'est pas sur l'appareil.
    private func storedVerdict(of claim: SealedStickerClaim, prism: [String]) async -> SealedStickerVerdict? {
        guard case .pack(let pack) = claim.ref else { return SealedStickerProof.verdict(of: claim, manifest: nil, prism: prism) }
        guard let key = StickerPackRevisionKey(citedBy: pack) else { return .refused }
        guard let manifest = await manifests.storedManifest(key) else { return nil }
        return SealedStickerProof.verdict(of: claim, manifest: manifest, prism: prism)
    }

    private func fetchMissing(prism: [String]) {
        let missing = Set(claims.values).filter { known[$0] == nil && !fetching.contains($0) && !resting.contains($0) }
        guard !missing.isEmpty else { return }
        fetching.formUnion(missing)
        let manifests = manifests
        Task { [weak self] in
            for claim in missing {
                let verdict = await Self.fetchedVerdict(of: claim, manifests: manifests, prism: prism)
                self?.settle(claim, as: verdict, prism: prism)
            }
        }
    }

    /// Le verdict du manifeste téléchargé (trois essais, `StickerPackRetry`). `nil` : le transport n'a pas répondu,
    /// rien n'est jugé. Une version inconnue (404) ou des octets corrompus sont une RÉPONSE : le sticker tombe.
    nonisolated static func fetchedVerdict(of claim: SealedStickerClaim, manifests: any StickerPackManifestProviding,
                                           prism: [String]) async -> SealedStickerVerdict? {
        guard case .pack(let pack) = claim.ref, let key = StickerPackRevisionKey(citedBy: pack) else { return .refused }
        do {
            return SealedStickerProof.verdict(of: claim, manifest: try await manifests.manifest(key), prism: prism)
        } catch StickerStoreError.corrupt {
            return .refused
        } catch StickerStoreError.refused {
            return .refused
        } catch {
            return nil
        }
    }

    private func settle(_ claim: SealedStickerClaim, as verdict: SealedStickerVerdict?, prism: [String]) {
        fetching.remove(claim)
        guard let verdict else { return rest(claim, prism: prism) }
        known[claim] = verdict
        publish()
    }

    /// Un manifeste injoignable se redemande après la pause, ou à la relecture suivante qui la suit.
    private func rest(_ claim: SealedStickerClaim, prism: [String]) {
        resting.insert(claim)
        let pause = retryPause
        Task { [weak self] in
            do { try await Task.sleep(for: pause) } catch { return }
            self?.resting.remove(claim)
            self?.fetchMissing(prism: prism)
        }
    }

    private func publish() {
        let fresh = claims.compactMapValues { known[$0] }
        guard fresh != verdicts else { return }
        verdicts = fresh
    }

    /// Sur la ligne que la cellule rend : un sticker REFUSÉ se lit par son texte de repli, sous « Sticker
    /// indisponible ». Un sticker prouvé est déjà posé par l'adoption ; un sticker en attente se lit par son texte.
    func annotate(_ message: inout MeeshyMessage, entry: E2EEPlaintextEntry) {
        guard case .readable(let content, _) = entry, let claim = Self.claim(of: content),
              known[claim] == .refused else { return }
        message.content = Self.unavailableNotice(over: content.text ?? "")
    }

    /// « Sticker indisponible », puis le texte que l'expéditeur a scellé pour les lecteurs qui ne le dessinent pas.
    nonisolated static func unavailableNotice(over text: String) -> String {
        let label = String(localized: "sticker.ref.unavailable", bundle: .main)
        return text.isEmpty ? label : label + "\n" + text
    }
}
