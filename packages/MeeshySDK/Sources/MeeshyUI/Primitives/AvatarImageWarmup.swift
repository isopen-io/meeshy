import UIKit
import MeeshySDK

/// **L'avatar d'une ligne se décode AVANT que la ligne se monte, hors du fil principal** (#24180).
///
/// Mesuré sur iPhone 18 Pro Max, build Release, au démarrage à froid : `CachedAvatarImage.init`
/// lisait le fichier de chaque avatar visible et le décodait sur le fil principal
/// (`WarmImageProbe` → `DiskCacheStore.warmedImage` → `ImageDownsampler`), de 10 à 35 ms dans
/// l'image gelée qui pose la liste. Décodé ici, au palier que l'`init` demandera, l'avatar est
/// RÉSIDENT quand la ligne se monte : l'`init` le sert depuis la mémoire, sans disque et sans
/// le flash « empreinte → image ».
///
/// L'`init` et le préchauffage lisent la clé et le palier par les deux fonctions ci-dessous, et
/// par elles seules : un écart entre eux ferait décoder une image que l'`init` ne trouverait pas.
public enum AvatarImageWarmup {

    /// Le palier de décodage d'un avatar affiché à `size` points, sur cet écran.
    public static func maxPixelSize(forAvatarOf size: CGFloat) -> CGFloat {
        DecodeBudget.maxPixelWidth(for: .fitting(CGSize(width: size, height: size)))
    }

    /// La clé sous laquelle le cache range l'avatar de cette adresse.
    nonisolated public static func cacheKey(for urlString: String) -> String {
        MeeshyConfig.resolveMediaURL(urlString)?.absoluteString ?? urlString
    }

    /// Décode, en parallèle et hors du fil principal, chaque avatar du cache disque que l'écran
    /// va monter à `size` points. Une adresse absente du disque ne coûte qu'une sonde.
    public static func decode(urlStrings: [String], size: CGFloat) async {
        await decode(urlStrings: urlStrings, maxPixelSize: maxPixelSize(forAvatarOf: size)) { key, maxPixelSize in
            CacheCoordinator.warmedImage(for: key, maxPixelSize: maxPixelSize)
        }
    }

    @concurrent
    nonisolated static func decode(
        urlStrings: [String],
        maxPixelSize: CGFloat,
        warm: @escaping @Sendable (String, CGFloat) -> UIImage?
    ) async {
        var seen = Set<String>()
        let keys = urlStrings.filter { !$0.isEmpty }.map(cacheKey(for:)).filter { seen.insert($0).inserted }
        await withTaskGroup(of: Void.self) { group in
            for key in keys {
                group.addTask { _ = warm(key, maxPixelSize) }
            }
        }
    }
}
