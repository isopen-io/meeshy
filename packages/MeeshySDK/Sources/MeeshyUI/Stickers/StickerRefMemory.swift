import Foundation
import UIKit
import MeeshySDK

/// **Ce qu'une référence de sticker a DÉJÀ dessiné, en mémoire (#26351).**
///
/// Une case de sticker ne commence plus vide : ce qui a été lu une fois se retrouve depuis l'`init` d'une vue,
/// sans attendre. Trois mémoires bornées, sûres d'un fil à l'autre :
/// - ce que dessine une référence de PACK pour un prisme — l'actif vérifié, ses textes, ses jauges —, sous la clé
///   de `StickerRefStill` ;
/// - le film lu d'un `.lottie`, sous l'empreinte de son actif ;
/// - l'image décodée d'un WebP de pack, sous l'empreinte de son actif.
///
/// `warm` lit AVANT que les cases paraissent ce que l'appareil garde déjà : l'application décide quand, ce type
/// ne fait que lire et retenir.
///
/// **Un sticker de BIBLIOTHÈQUE et un média de FOURNISSEUR n'y entrent jamais** (`StickerRefStill.memoKey`) : le
/// premier passe toujours par `UserStickerStore` — un lecteur, cinq minutes —, le second par son résolveur, KLIPY
/// interdisant de garder ses médias. Un emoji se peint sans lecture, et un repli ne se retient pas : une lecture
/// manquée se retente. Tout s'oublie à la fermeture de session (`purge`), avec `StickerRefStill`.
nonisolated public enum StickerRefMemory {

    // MARK: - Ce que dessine une référence de pack

    /// Ce que la mémoire garde de cette référence pour ce prisme, sans rien lire.
    public static func artwork(for ref: StickerReference, prism: [String]) -> StickerRefArtwork? {
        guard case .pack = ref, let key = StickerRefStill.memoKey(ref, prism: prism) else { return nil }
        return drawn.object(forKey: key as NSString)?.artwork
    }

    /// Retient ce qu'une référence de pack dessine pour ce prisme. Tout le reste est ignoré : un sticker de
    /// bibliothèque, un média de fournisseur, un emoji, un repli.
    public static func remember(_ artwork: StickerRefArtwork, for ref: StickerReference, prism: [String]) {
        guard case .pack = ref, case .pack(let pack) = artwork,
              let key = StickerRefStill.memoKey(ref, prism: prism) else { return }
        drawn.setObject(Drawn(artwork), forKey: key as NSString, cost: pack.data.count)
    }

    /// Ce que l'appareil sait DÉJÀ dessiner de cette référence : de la mémoire, sinon lu hors du fil principal
    /// et sans réseau (`StickerRefLoading.storedArtwork`), puis retenu. `nil` dès qu'une pièce manque.
    @concurrent
    static func stored(_ ref: StickerReference, prism: [String], loader: any StickerRefLoading) async -> StickerRefArtwork? {
        if let kept = artwork(for: ref, prism: prism) { return kept }
        guard let read = await loader.storedArtwork(for: ref, prism: prism) else { return nil }
        remember(read, for: ref, prism: prism)
        return read
    }

    /// **Lit ces références avant que leurs cases paraissent** : pour chaque item de pack, ce que l'appareil en
    /// garde — jamais le réseau —, et le film de son `.lottie`. Dans l'ordre reçu, hors du fil principal ; une
    /// tâche annulée s'arrête entre deux références.
    @concurrent
    public static func warm(_ refs: [StickerReference], prism: [String],
                            loader: any StickerRefLoading = StickerRefLoader.shared) async {
        for ref in refs {
            guard !Task.isCancelled else { return }
            guard case .pack = ref else { continue }
            guard case .pack(let pack)? = await stored(ref, prism: prism, loader: loader),
                  pack.format == .lottie else { continue }
            await readFilm(pack.data, sha256: pack.sha256)
        }
    }

    // MARK: - Le film d'un `.lottie`

    /// Le film déjà lu de l'actif de cette empreinte, sans attendre.
    static func film(for sha256: String) -> LottieFilmSource? {
        films.object(forKey: sha256 as NSString)
    }

    /// Le film d'un actif vérifié : de la mémoire, sinon son fichier posé sous son empreinte puis lu à son tour
    /// dans la file de lecture, et retenu. `nil` quand l'actif ne se lit pas.
    @concurrent
    @discardableResult
    static func readFilm(_ data: Data, sha256: String) async -> LottieFilmSource? {
        if let kept = film(for: sha256) { return kept }
        guard let file = await StickerFilmFile.url(for: data, sha256: sha256),
              let read = await LottieFilm.load(url: file) else { return nil }
        films.setObject(read, forKey: sha256 as NSString)
        return read
    }

    // MARK: - L'image décodée d'un WebP de pack

    /// L'image déjà décodée de l'actif de cette empreinte, sans attendre.
    static func image(for sha256: String) -> StickerImagePresentation? {
        images.object(forKey: sha256 as NSString)?.presentation
    }

    static func keep(_ presentation: StickerImagePresentation, for sha256: String) {
        images.setObject(DecodedImage(presentation), forKey: sha256 as NSString, cost: weight(of: presentation))
    }

    /// Les octets qu'une image décodée occupe ; une image répétée par la cadence ne pèse qu'une fois.
    private static func weight(of presentation: StickerImagePresentation) -> Int {
        switch presentation {
        case .animated(let decoded):
            var seen = Set<ObjectIdentifier>()
            return decoded.frames.reduce(0) { seen.insert(ObjectIdentifier($1)).inserted ? $0 + $1.bytesPerRow * $1.height : $0 }
        case .still(let image):
            return image.cgImage.map { $0.bytesPerRow * $0.height } ?? 0
        }
    }

    // MARK: - Oublier

    /// Oublie tout : à la déconnexion et à la bascule de compte, avec `UserStickerStore` et `StickerRefStill`.
    public static func purge() {
        drawn.removeAllObjects()
        films.removeAllObjects()
        images.removeAllObjects()
    }

    // MARK: - Les mémoires

    /// `NSCache` veut une classe ; il évince sur le fil qu'il choisit, d'où la `deinit` hors de tout acteur.
    nonisolated private final class Drawn: Sendable {
        let artwork: StickerRefArtwork
        init(_ artwork: StickerRefArtwork) { self.artwork = artwork }
        nonisolated deinit {}
    }

    /// La boîte d'une image décodée : seules les vues la posent et la relisent, depuis le fil principal.
    nonisolated private final class DecodedImage {
        let presentation: StickerImagePresentation
        init(_ presentation: StickerImagePresentation) { self.presentation = presentation }
        nonisolated deinit {}
    }

    /// Les actifs des références dessinées, bornés en OCTETS : un film pèse au plus 96 Ko, une image 500 Ko.
    private nonisolated static let drawn: LockedCache<NSString, Drawn> = LockedCache({
        let cache = NSCache<NSString, Drawn>()
        cache.totalCostLimit = 16 * 1024 * 1024
        return cache
    }())

    /// Les films lus, bornés en NOMBRE comme ceux du catalogue : ce sont les modèles que lottie-ios garde déjà
    /// dans son propre cache, partagés et non copiés.
    private nonisolated static let films: LockedCache<NSString, LottieFilmSource> = LockedCache({
        let cache = NSCache<NSString, LottieFilmSource>()
        cache.countLimit = 48
        return cache
    }())

    /// Les images décodées, bornées en OCTETS : une image fixe de 512 px pèse 1 Mo, un cycle animé plusieurs.
    private nonisolated static let images: LockedCache<NSString, DecodedImage> = LockedCache({
        let cache = NSCache<NSString, DecodedImage>()
        cache.totalCostLimit = 48 * 1024 * 1024
        return cache
    }())
}
