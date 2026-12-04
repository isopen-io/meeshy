package me.meeshy.sdk.model.relation

import me.meeshy.sdk.model.AgeClass

/**
 * LE CONSENTEMENT DE L'ÉMETTEUR RÉSOLU DEPUIS CE QUE LA PAIRE A STOCKÉ — le miroir Kotlin de la partie « défaut » de
 * `resolveEmitterConsent` (`packages/shared/utils/relation-emitter-consent.ts`), pour les features hors pacte du Sang.
 * Le serveur reste l'autorité : ceci sert à ne pas PROPOSER ce qu'il refusera.
 *
 * - une garde LÉGALE ([RelationFeature.hasLegalGuard]) que l'appelant ne dit pas levée FERME ;
 * - `false` stocké ferme, `true` stocké ouvre ;
 * - un émetteur mineur ([RelationFeature.isMinorStoredOnly]) n'est servi que par un accord stocké (C7) ;
 * - sinon, le DÉFAUT du niveau (`RELATION_LEVEL_DEFAULT_ON`), jugé sur le LIEN RÉEL pour une feature à garde légale —
 *   jamais sur le privilège d'équipe (G2, #18749) : entre deux collègues sans lien, rien de la santé ne part sans accord
 *   stocké.
 *
 * Le pacte du Sang (`bloodBundleAccepted`, le verrou) n'est pas rejoué ici.
 */
public object RelationEmitterDefault {

    /** Le niveau du lien RÉEL de la paire, sans privilège d'équipe (`effectiveRelationLevel`). */
    public fun realLevel(input: RelationAccessInput): RelationLevel =
        RelationAccess.combinedLevel(input.grantedByViewer, input.grantedByTarget, input.sharesCommunity)

    public fun consent(
        feature: RelationFeature,
        stored: Boolean?,
        effectiveLevel: RelationLevel,
        realLevel: RelationLevel,
        legallyBlocked: Boolean?,
        emitterMinor: Boolean,
    ): RelationConsent {
        if (legallyBlocked == true || (feature.hasLegalGuard && legallyBlocked != false)) return RelationConsent.REFUSED
        if (stored == false) return RelationConsent.REFUSED
        if (stored == true) return RelationConsent.GRANTED
        if (emitterMinor && feature.isMinorStoredOnly) return RelationConsent.REFUSED
        val floor = feature.emitterConsentDefaultLevel ?: return RelationConsent.REFUSED
        val judged = if (feature.hasLegalGuard) realLevel else effectiveLevel
        return if (judged >= floor) RelationConsent.GRANTED else RelationConsent.REFUSED
    }

    /** La loi, le niveau effectif lu d'abord, le consentement jugé ensuite (`resolveRelationAccessWithStoredConsent`). */
    public fun resolveWithStoredConsent(input: RelationAccessInput, stored: Boolean?, legallyBlocked: Boolean?): RelationAccess {
        val probe = RelationAccess.resolve(input.copy(consent = RelationConsent.UNKNOWN))
        if (!probe.requiresConsent) return probe
        val consent = consent(
            feature = input.feature,
            stored = stored,
            effectiveLevel = probe.effectiveLevel,
            realLevel = realLevel(input),
            legallyBlocked = legallyBlocked,
            emitterMinor = input.targetMinor == AgeClass.MINOR,
        )
        return RelationAccess.resolve(input.copy(consent = consent))
    }
}
