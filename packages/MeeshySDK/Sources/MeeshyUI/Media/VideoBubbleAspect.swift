import CoreGraphics

/// #25459 — **le cadre d'une vidéo se pose dans sa forme FINALE dès la première
/// image.** Loi pure : quel ratio la bulle rend, à partir de ce qu'elle sait.
///
/// Les dimensions de la pièce (`attachment.width/height`) sont connues dès la
/// première image — l'envoi les écrit déjà orientées (taille d'AFFICHAGE, après
/// `preferredTransform`). Les mesures qui arrivent après coup (ratio de l'asset,
/// de la vignette) ne les remplacent que si elles les CONTREDISENT : une vidéo
/// portrait enregistrée en paysage + rotation par un ancien client. Un écart
/// d'arrondi (pixels impairs, recadrage d'encodeur) ne redessine rien.
public nonisolated enum VideoBubbleAspect {

    /// En deçà, une mesure CONFIRME les dimensions connues.
    public static let tolerance: CGFloat = 0.03

    public static let fallback: CGFloat = 16.0 / 9.0

    public static func ratio(metadata: CGFloat?, display: CGFloat?, thumbnail: CGFloat?) -> CGFloat {
        let measured = valid(display) ?? valid(thumbnail)
        guard let known = valid(metadata) else { return measured ?? fallback }
        guard let measured, abs(measured - known) / known > tolerance else { return known }
        return measured
    }

    private static func valid(_ ratio: CGFloat?) -> CGFloat? {
        guard let ratio, ratio.isFinite, ratio > 0 else { return nil }
        return ratio
    }
}
