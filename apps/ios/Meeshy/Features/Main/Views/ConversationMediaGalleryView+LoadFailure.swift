import SwiftUI
import MeeshySDK
import MeeshyUI

// MARK: - Un média introuvable a un état DESSINÉ (#8141)

/// L'état de chargement d'une page image de la galerie.
///
/// Un fichier purgé, expiré ou refusé (`404`/`410`/`403`) ne produira jamais
/// d'image : la page restait sur un indicateur de chargement sans fin, sur
/// fond noir, sans rien à faire. L'échec est maintenant un état, et « Réessayer »
/// en sort par une NOUVELLE tentative — `attempt` change l'identité du
/// chargeur, donc sa requête est rejouée au lieu d'être supposée.
nonisolated struct GalleryImageLoadPhase: Equatable {
    private(set) var isFailed = false
    private(set) var attempt = 0

    /// Le réseau n'a rien rendu pour la tentative COURANTE. Une tentative déjà
    /// remplacée par « Réessayer » ne peut plus faire échouer la page.
    mutating func fail(attempt reported: Int) {
        guard reported == attempt else { return }
        isFailed = true
    }

    mutating func retry() {
        isFailed = false
        attempt += 1
    }
}

/// Ce que le chargement SYNCHRONE d'une vidéo a produit.
nonisolated enum GalleryVideoLoadVerdict: Equatable {
    case mounted
    case failed
}

/// Ce qui tient le centre d'une page vidéo.
nonisolated enum GalleryVideoCenter: Equatable {
    case transport
    case playOrDownload
    case unavailable
}

/// **Une vidéo que le moteur n'a pas montée a un état DESSINÉ.**
///
/// `load()` pose la piste active avant de trouver un lecteur, et ne fait rien
/// d'asynchrone : un lecteur absent juste après l'appel est un échec définitif.
/// La page se croyait pourtant « attachée » sur la seule URL, retirait son
/// bouton et restait noire.
nonisolated enum GalleryVideoLoadRule {
    static func verdict(enginePlayerPresent: Bool) -> GalleryVideoLoadVerdict {
        enginePlayerPresent ? .mounted : .failed
    }

    static func center(loadFailed: Bool, isPlayerAttached: Bool) -> GalleryVideoCenter {
        if loadFailed { return .unavailable }
        return isPlayerAttached ? .transport : .playOrDownload
    }

    /// Les zones de saut n'existent que sur une piste réellement montée.
    static func seekZonesArmed(isActive: Bool, center: GalleryVideoCenter) -> Bool {
        isActive && center == .transport
    }
}

/// Pictogramme + phrase + « Réessayer », posés au centre du cadre. Ni image
/// brisée, ni indicateur : l'absence se DIT.
struct GalleryMediaUnavailableView: View {
    let onRetry: () -> Void

    var body: some View {
        VStack(spacing: MeeshySpacing.mdPlus) {
            Image(systemName: "photo.badge.exclamationmark")
                .font(MeeshyFont.relative(MeeshyIconSize.hero))
                .foregroundStyle(Color.white.opacity(MeeshyOpacity.strong))
                .accessibilityHidden(true)
            Text(String(localized: "gallery.media.unavailable", defaultValue: "Ce média n'est plus disponible", bundle: .main))
                .font(.subheadline)
                .foregroundStyle(MeeshyColors.mediaChromeSecondary)
                .multilineTextAlignment(.center)
            Button(action: onRetry) {
                Text(String(localized: "common.retry", defaultValue: "Réessayer", bundle: .main))
                    .font(.subheadline.weight(.semibold))
                    .foregroundStyle(MeeshyColors.mediaChromeForeground)
                    .padding(.horizontal, MeeshySpacing.lg)
                    .frame(minHeight: MeeshyControlSize.tapTarget)
                    .background(Capsule().fill(Color.white.opacity(MeeshyOpacity.light)))
            }
            .buttonStyle(.plain)
        }
        .padding(MeeshySpacing.xxl)
        .accessibilityElement(children: .contain)
    }
}
