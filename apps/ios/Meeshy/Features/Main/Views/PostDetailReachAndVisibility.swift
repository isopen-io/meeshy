import CoreGraphics
import Foundation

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
