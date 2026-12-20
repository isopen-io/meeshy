import CoreGraphics

/// **ROULEAU** — quand le fil demande la page plus ancienne : `screensAhead`
/// hauteurs d'ÉCRAN avant le bord chargé, jamais au bord lui-même (sinon
/// rebond élastique, puis insertion sous le doigt). Le fil est retourné : le
/// bord des messages anciens est le HAUT du contenu, donc la distance se lit
/// depuis la fin du contenu.
nonisolated enum MessageListOlderPagination {
    static let screensAhead: CGFloat = 4

    static func isDue(contentHeight: CGFloat, frameHeight: CGFloat, contentOffsetY: CGFloat) -> Bool {
        guard contentHeight > frameHeight else { return false }
        let distanceToLoadedEdge = contentHeight - contentOffsetY - frameHeight
        return distanceToLoadedEdge < frameHeight * screensAhead
    }
}
