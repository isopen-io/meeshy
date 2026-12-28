/**
 * **LES POSITIONS OÙ LA PASSERELLE VERSE UNE PERSONNE** (#26651) — les seules
 * clés que `observedPeople` suit, et la règle d'iOS (`KnownPeopleCarriers.swift`,
 * qui lit des types) écrite pour des réponses que le web garde telles quelles.
 *
 * Une réponse porte aussi des documents LIBRES, que leur auteur écrit et que la
 * passerelle rend tels quels : `storyEffects`, `metadata`, tout `payload`.
 * Appris là, un nom inventé prenait la place du vrai dans le fil, les
 * commentaires, la liste et les conversations. La liste est donc FERMÉE : une
 * clé inconnue ne se lit pas. Une position oubliée ici coûte une demande
 * d'identité ; un document libre oublié dans une liste d'exclusions laisserait
 * se faire passer pour quelqu'un.
 *
 * Une clé entre ici quand la passerelle compose elle-même ce qu'elle contient,
 * jamais quand un membre l'écrit : `identity-refs.test.ts` compare la liste aux
 * colonnes `Json` du schéma. N'y sont pas, à dessein : `referrals`, dont l'`id`
 * est celui du parrainage et non d'un compte.
 */
const PAGES = [
  'pages', 'page', 'head', 'items', 'rows', 'records', 'results', 'hits', 'requests', 'suggestions',
  'conversations', 'messages', 'posts', 'comments', 'replies', 'repliesPreview', 'notifications',
] as const;

const SERVED_OBJECTS = ['conversation', 'community', 'post', 'lastMessage', 'replyTo', 'forwardedFrom', 'repostOf'] as const;

const PEOPLE = [
  'author', 'sender', 'receiver', 'user', 'actor', 'peer', 'person', 'profile', 'identity', 'creator', 'createdByUser',
  'participants', 'members', 'mentions', 'mentionedUsers', 'users', 'friends', 'people', 'viewers',
] as const;

/** Les écrans d'administration : leurs lignes nomment qui a agi, et sur qui. */
const ADMIN_PEOPLE = [
  'admin', 'subject', 'owner', 'reporter', 'moderator', 'reportedEntity', 'createdBy', 'sentBy', 'inAppSentBy', 'bannedBy', 'liftedBy', 'closedBy',
  'updatedByPerson', 'persona', 'controlledUsers', 'staff', 'contacts', 'other', 'topAuthors', 'topSenders',
] as const;

export const PERSON_POSITIONS: ReadonlySet<string> = new Set<string>([...PAGES, ...SERVED_OBJECTS, ...PEOPLE, ...ADMIN_PEOPLE]);
