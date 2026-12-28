/// DES LECTURES DU MÊME RÉGLAGE QUI SE CROISENT (#26646) — la plus récemment DEMANDÉE l'emporte, pas la dernière arrivée.
///
/// - Le numéro se prend au départ de la lecture, et se présente avec sa réponse.
/// - Une réponse plus ancienne que ce qui est appliqué se tait. Si la plus récente échoue, l'autre s'applique.
/// - Un geste local passe devant toutes les lectures parties avant lui.
public struct ReadOrder: Sendable {
    private var lastAsked = 0
    private var lastApplied = 0

    public init() {}

    public mutating func ask() -> Int {
        lastAsked += 1
        return lastAsked
    }

    /// Vrai quand rien de plus récent n'est appliqué ; la réponse compte alors comme appliquée.
    public mutating func apply(_ asked: Int) -> Bool {
        guard asked > lastApplied else { return false }
        lastApplied = asked
        return true
    }

    /// Un geste vient de poser la valeur : les réponses aux lectures parties avant lui se tairont.
    public mutating func overrule() {
        lastApplied = lastAsked
    }
}
