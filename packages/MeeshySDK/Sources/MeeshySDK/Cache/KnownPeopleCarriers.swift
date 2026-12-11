import Foundation

// Les charges décodées qui servent une personne AVEC son contour (#10713, #10945) : chacune dit qui elle porte. Une
// charge qui ne sert pas le contour n'a pas sa place ici, car son silence effacerait un contour connu.

extension MeeshyMessage: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        guard !senderIsAnonymous, let userId = senderUserId, !userId.isEmpty else { return [] }
        return [KnownPerson(id: userId, name: senderName, username: senderUsername, avatarURL: senderAvatarURL, ring: senderRing)]
    }
}

extension MeeshyConversation: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        guard let userId = participantUserId, !userId.isEmpty else { return [] }
        return [KnownPerson(id: userId, name: nil, username: participantUsername, avatarURL: participantAvatarURL, ring: participantRing)]
    }
}

extension FeedPost: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        guard !authorId.isEmpty else { return [] }
        return [KnownPerson(id: authorId, name: author, username: authorUsername, avatarURL: authorAvatarURL, ring: authorRing)]
    }
}

extension StoryGroup: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        [KnownPerson(id: id, name: nil, username: username, avatarURL: avatarURL, ring: authorRing)]
    }
}

extension PaginatedParticipant: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        guard !isAnonymous, let userId, !userId.isEmpty else { return [] }
        return [KnownPerson(id: userId, name: displayName, username: username, avatarURL: avatar, ring: avatarRing)]
    }
}

extension FriendRequestUser: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        [KnownPerson(id: id, name: name, username: username, avatarURL: avatar, ring: avatarRing)]
    }
}

extension MeeshyUser: KnownPeopleCarrying {
    public var knownPeople: [KnownPerson] {
        [KnownPerson(id: id, name: displayName, username: username, avatarURL: avatar, ring: profileDecor?.avatarRing)]
    }
}
