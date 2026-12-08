import CoreGraphics

// MARK: - Ce qu'un film de sticker joue (#22856)

/// **La loi de lecture d'un film de sticker** — pure, donc éprouvée sans écran.
///
/// Un film simple boucle en entier. Un film à ENTRÉE — la fusion de deux
/// stickers qui se complètent — joue tout une fois, puis ne reprend que sa
/// boucle, à partir de `loopFrom` : l'entrée raconte la rencontre, elle ne se
/// rejoue pas à chaque tour.
///
/// `loopFrom` est compté en images depuis le début du film, tel que l'index
/// des films l'annonce. Une valeur hors du film (négative, nulle, ou au-delà
/// de la dernière image) rend la boucle entière : un index abîmé ne fige
/// jamais un sticker.
nonisolated public struct StickerFilmPlayback: Equatable, Sendable {
    public let fromFrame: CGFloat
    public let toFrame: CGFloat
    public let loops: Bool
    /// Le film boucle en entier : il n'a pas d'entrée.
    public let wholeFilm: Bool

    /// - Parameter entered: l'entrée a déjà été jouée jusqu'au bout.
    public static func resolve(loopFrom: Int, startFrame: CGFloat, endFrame: CGFloat, entered: Bool) -> StickerFilmPlayback {
        let loopStart = startFrame + CGFloat(max(0, loopFrom))
        guard loopStart > startFrame, loopStart < endFrame else {
            return StickerFilmPlayback(fromFrame: startFrame, toFrame: endFrame, loops: true, wholeFilm: true)
        }
        guard entered else {
            return StickerFilmPlayback(fromFrame: startFrame, toFrame: endFrame, loops: false, wholeFilm: false)
        }
        return StickerFilmPlayback(fromFrame: loopStart, toFrame: endFrame, loops: true, wholeFilm: false)
    }

    /// L'image qui représente le sticker quand rien ne bouge : celle où sa
    /// boucle commence. Pour une fusion, c'est le sticker ENTIER, pas le début
    /// de la rencontre.
    public static func restFrame(loopFrom: Int, startFrame: CGFloat, endFrame: CGFloat) -> CGFloat {
        resolve(loopFrom: loopFrom, startFrame: startFrame, endFrame: endFrame, entered: true).fromFrame
    }
}
