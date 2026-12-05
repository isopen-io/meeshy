import CoreGraphics
import Foundation

/// Pure formatter for the author "reach line" (`@pseudo · 📊 impressions · 👁 vues`),
/// shared by the inline author block (`authorReachLine`) and the collapsed header
/// reveal (`authorRevealView`). Stats are author-only.
///
/// "Vues" = `Post.viewCount` (EVERY view — a returning reader counts again, #10483;
/// distinct people are `uniqueViewCount`) — the SAME metric the
/// story viewer shows, so Detail / Reel / Story / Feed all report identical numbers for
/// the same Post. `postOpenCount` stays server-side for analytics
/// but is no longer the displayed "views" label.
enum PostReachFormatter {

    /// Ce que la ligne de portée doit AFFICHER — plus les nombres eux-mêmes.
    ///
    /// Elle a porté `views` / `impressions` sous forme de chaînes déjà abrégées
    /// jusqu'à 239i. Depuis que chaque métrique se rend par `ReachMetricLabel`
    /// — qui doit recevoir le COMPTE, pour pouvoir en dire l'abrégé à l'écran et
    /// la valeur exacte à VoiceOver — ces deux chaînes n'étaient plus lues que
    /// pour leur nullité. Les garder aurait laissé un second chemin de formatage
    /// vivant et non rendu : exactement la branche morte que 238i a trouvée dans
    /// `StatRing`.
    ///
    /// Il reste donc à ce type ce que lui seul décide : le pseudo, et le fait
    /// que les statistiques soient **réservées à l'auteur**.
    struct Components: Equatable {
        let pseudo: String?     // "@marie" or nil
        let showsStats: Bool    // author-only
    }

    /// L'ordre UNIQUE des compteurs de portée, celui du fil et des réels :
    /// « Impressions · Vues » (#21859). Le détail et son en-tête flottant le
    /// disaient à l'envers.
    static let metricOrder: [PostReachMetric] = [.impressions, .views]

    static func components(username: String?, isAuthor: Bool) -> Components {
        Components(
            pseudo: username.flatMap { $0.isEmpty ? nil : "@\($0)" },
            showsStats: isAuthor
        )
    }
}

/// Un compteur de portée : son icône. Le libellé se localise à l'affichage
/// (`PostReachMetrics`).
enum PostReachMetric: Equatable {
    case impressions
    case views

    var icon: String {
        switch self {
        case .impressions: return "chart.bar.fill"
        case .views: return "eye.fill"
        }
    }
}

/// Le compteur d'une action qu'on peut faire soi-même (repartager, enregistrer),
/// tel qu'il s'affiche pendant la bascule optimiste : le nombre servi, corrigé
/// de ma participation locale quand elle diffère de celle que le serveur a déjà
/// comptée. Partagé par le détail, qui rejoint le fil (#21859).
enum PostEngagementCount {
    static func displayed(served: Int, servedParticipation: Bool, localParticipation: Bool) -> Int {
        let correction = (localParticipation ? 1 : 0) - (servedParticipation ? 1 : 0)
        return max(0, served + correction)
    }
}

/// Pure visibility test for the inline story canvas inside the detail ScrollView.
/// `canvasFrame` is the canvas frame in the named scroll coordinate space
/// (`0` = top of the scroll viewport); `viewportHeight` is the ScrollView's own
/// height. Returns true while ANY part is on-screen (pause audio only once the
/// canvas is FULLY off-screen).
enum StoryCanvasVisibility {
    static func isVisible(canvasFrame: CGRect, viewportHeight: CGFloat) -> Bool {
        canvasFrame.maxY > 0 && canvasFrame.minY < viewportHeight
    }
}

/// Pure mute/pause policy for the inline story canvas in PostDetailView, shared by
/// BOTH the native story canvas and the STORY-repost canvas so the two paths can't
/// drift (RF3). The canvas pauses when scrolled fully off-screen OR while a call
/// owns the audio session. Audio is ON by DEFAULT in detail (`isCanvasMuted`
/// starts `false`) — the detail viewer matches the native story experience,
/// unlike the muted feed. A local mute toggle in the actions bar (B3.6,
/// Task E2) lets the viewer silence it; this policy only governs PAUSE, never
/// that mute state. The toggle itself is gated on a canvas actually being
/// rendered (`BackgroundSoundBadge.detailCanvasIsRendered`, E2 DoD correctif
/// rev.14) — a plain non-story post carrying its own background sound never
/// mounts one, since no canvas plays here for it to control.
/// **La commande du viewer est le TROISIÈME terme** (#5602, directive porteur
/// 2026-09-07 : « avec même action stop play quand on touche »).
///
/// Les deux premiers termes sont SUBIS — la scène sort de l'écran, un appel
/// prend la session audio. Aucun ne se commande. `SceneMotion` porte pourtant
/// la directive du 2026-09-06 depuis son premier jour : « Une scène cinématique
/// […] doit être considérée comme une vidéo ! Le bouton stop et play permet
/// d'arrêter tout ou de poursuivre tout. » La fiche détail n'avait aucun des
/// deux.
///
/// > **Le terme du viewer est un OU, pas un ET** : arrêter doit arrêter, quelle
/// > que soit la visibilité. Un `&&` aurait fait reprendre la lecture au
/// > premier défilement, en donnant au bouton l'air d'un raté plutôt que d'une
/// > absence.
///
/// « arrêter TOUT » : les trois chemins de rendu du détail (mosaïque,
/// mono-scène, republication) reçoivent le même terme — sans quoi couper la
/// lecture depuis la trace laisserait jouer le canvas d'à côté.
enum StoryDetailPlaybackPolicy {
    /// `viewerPaused` a un défaut pour que le sens de la règle reste lisible
    /// à l'appel : « visible, pas d'appel » est l'état nominal, et un site qui
    /// n'expose aucune commande ne doit pas avoir à écrire `false`.
    static func isPaused(visible: Bool, callActive: Bool, viewerPaused: Bool = false) -> Bool {
        !visible || callActive || viewerPaused
    }
}
