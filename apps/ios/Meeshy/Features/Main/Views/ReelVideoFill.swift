import CoreGraphics

/// **Une vidéo verticale proche du 9:16 remplit la page du lecteur de réels,
/// bord à bord ; tout autre format garde l'ajustement sur son fond**
/// (décision porteur du 2026-12-19, #24944 : « la vidéo 9:16 doit remplir
/// l'écran bord à bord »). Elle remplace, pour ce point, les directives du
/// 2026-08-30 et du 2026-09-17, qui ajustaient tout réel.
///
/// Lecteur de réels uniquement : les scènes composées restent ajustées.
nonisolated enum ReelVideoFill: Equatable {
    case fill
    case fit

    /// Les ratios largeur / hauteur qui remplissent. 0,45 couvre le 9:19,5 de
    /// l'écran d'un iPhone (0,4615, une capture d'écran filmée), 0,60 le 3:5 ;
    /// le 9:16 (0,5625) et le 9:18 (0,5) sont dedans. Le 2:3 (0,667) et le 3:4
    /// (0,75) restent ajustés : les remplir rognerait plus de 30 % de leur largeur.
    static let fillableAspects: ClosedRange<CGFloat> = 0.45...0.60

    /// Sans dimensions valides, la vidéo reste ajustée : remplir à l'aveugle
    /// couperait les deux tiers d'une vidéo paysage.
    static func mode(width: Int?, height: Int?) -> ReelVideoFill {
        guard let width, let height, width > 0, height > 0 else { return .fit }
        let aspect = CGFloat(width) / CGFloat(height)
        return fillableAspects.contains(aspect) ? .fill : .fit
    }
}
