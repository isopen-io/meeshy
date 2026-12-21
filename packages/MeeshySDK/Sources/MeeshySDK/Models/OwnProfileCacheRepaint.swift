import Foundation

extension MeeshyUser {
    /// Ma fiche gardée par le cache, repeinte par mon compte tel que je viens de l'écrire (#24912) : nom, pseudo,
    /// bio, photo, bannière, accent, ville et voix publique. Ce que le compte ne porte pas (présence, échantillon de
    /// voix, adresses servies) reste celui du cache. `nil` quand rien ne change ou que la fiche est celle d'un autre.
    public func carryingOwnEdits(from me: MeeshyUser) -> MeeshyUser? {
        guard id == me.id else { return nil }
        let identity = repaintingPublicProfile(
            username: me.username, firstName: me.firstName, lastName: me.lastName,
            displayName: me.displayName, avatar: me.avatar, banner: me.banner,
            profileAccentColor: me.profileAccentColor
        )
        let repainted = identity.applyingFiche(ProfileFicheChange(own: me, over: self))
        let unchanged = repainted.showsSameFiche(as: self)
            && repainted.username == username && repainted.firstName == firstName
            && repainted.lastName == lastName && repainted.displayName == displayName
            && repainted.avatar == avatar && repainted.banner == banner
            && repainted.profileAccentColor == profileAccentColor
        return unchanged ? nil : repainted
    }
}

extension ProfileFicheChange {
    /// Ma fiche telle que mon compte la dit : ce qu'il porte vaut, effacement compris ; le reste vient du cache.
    init(own me: MeeshyUser, over cached: MeeshyUser) {
        self.init(
            bio: me.bio,
            profileDecor: me.profileDecor ?? cached.profileDecor,
            voicePublic: me.voicePublic ?? cached.voicePublic ?? false,
            voiceSampleUrl: cached.voiceSampleUrl,
            voiceSampleDurationMs: cached.voiceSampleDurationMs,
            voiceQuality: cached.voiceQuality,
            city: me.city,
            addresses: me.addresses ?? cached.addresses ?? ServedProfileAddresses([]),
            lockedAddresses: cached.lockedAddresses ?? ServedLockedAddresses([]),
            timezone: me.timezone ?? cached.timezone
        )
    }
}
