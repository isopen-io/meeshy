import { parsePersonProfileDecor, type ServedProfileDecorItem } from '@meeshy/shared/types/profile-decor';

import type { IdentityRef, KnownPeopleStore, ObservedPerson } from './known-people-store';

/**
 * **LES PERSONNES D'UNE CHARGE, ET LA LISTE RÉDUITE RÉSOLUE** (#23240, #23274).
 *
 * `observedPeople` lit, dans n'importe quelle charge décodée, chaque personne
 * ENTIÈRE qu'elle sert : un objet qui porte un `username` et un identifiant
 * (`userId`, sinon `id`). Le contour se lit sur la personne, sinon sur le
 * participant qui la porte (`participant.profileDecor` est celui de son
 * compte, `list-identity-refs.ts`). Une personne servie AVEC sa version est
 * complète : un contour absent est un contour retiré. Une personne réduite
 * (`{ id, identityVersion }`, sans `username`) n'est jamais une observation :
 * elle n'efface rien.
 *
 * `hydratedListRows` rend aux lignes de `GET /conversations` réduites
 * (capacité `identity-ref`) la forme entière, depuis le cache : toute surface
 * en aval lit la même charge qu'avant. Contrat de lecture (#23274) : au niveau
 * participant, `displayName`/`avatar` ABSENT vaut celui du compte, `null`
 * reste `null`.
 *
 * `hydratedMessages` fait de même pour l'auteur de chaque message d'une fenêtre
 * (#26651, capacité `identity-ref-messages`), la seule personne versionnée que
 * `messages-list-query.ts` y pose. L'auteur SEUL, comme sur iOS : le reste d'un
 * message porte ce que des gens y ont écrit, et une imitation de personne
 * réduite n'y trouverait jamais d'identité.
 */

type Loose = Readonly<Record<string, unknown>>;

const isRecord = (value: unknown): value is Loose => typeof value === 'object' && value !== null && !Array.isArray(value);
const text = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
const ringOf = (record: Loose): ServedProfileDecorItem | null => parsePersonProfileDecor(record['profileDecor'])?.avatarRing ?? null;

const MAX_DEPTH = 8;
const MAX_NODES = 40_000;

/**
 * L'AUTEUR D'UN MESSAGE EST UN PARTICIPANT, versionné comme son COMPTE : le nom
 * et la photo qu'il porte peuvent être ceux de CETTE conversation (un surnom).
 * Rangés sous la version du compte, ils nommeraient la personne ainsi partout.
 */
const mayWearLocalName = (record: Loose, account: string): boolean => {
  const id = text(record['id']);
  return id !== null && id !== account && text(record['identityVersion']) !== null;
};

function personOf(record: Loose, carrierRing: ServedProfileDecorItem | null | undefined): ObservedPerson | null {
  const id = text(record['userId']) ?? text(record['id']);
  const username = text(record['username']);
  if (id === null || username === null) return null;
  const identityVersion = text(record['identityVersion']);
  const ring = 'profileDecor' in record ? ringOf(record) : carrierRing;
  if (mayWearLocalName(record, id)) return { id, username, ...(ring == null ? {} : { ring }) };
  const complete = identityVersion !== null;
  return {
    id,
    username,
    ...('displayName' in record ? { displayName: text(record['displayName']) } : {}),
    ...('avatar' in record ? { avatar: text(record['avatar']) } : {}),
    ...(ring !== undefined && (ring !== null || complete) ? { ring } : complete ? { ring: null } : {}),
    ...(complete ? { identityVersion } : {}),
  };
}

export function observedPeople(value: unknown): readonly ObservedPerson[] {
  const found: ObservedPerson[] = [];
  let budget = MAX_NODES;
  const visit = (node: unknown, depth: number, carrierRing: ServedProfileDecorItem | null | undefined): void => {
    if (depth > MAX_DEPTH || budget <= 0) return;
    budget -= 1;
    if (Array.isArray(node)) {
      node.forEach((child) => visit(child, depth + 1, undefined));
      return;
    }
    if (!isRecord(node)) return;
    const person = personOf(node, carrierRing);
    if (person !== null) found.push(person);
    const childRing = isRecord(node['user']) ? ('profileDecor' in node ? ringOf(node) : undefined) : undefined;
    Object.entries(node).forEach(([key, child]) => {
      if (typeof child === 'object' && child !== null) visit(child, depth + 1, key === 'user' ? childRing : undefined);
    });
  };
  visit(value, 0, undefined);
  return found;
}

type ReducedPerson = Loose & { readonly identityVersion: string };

const isReduced = (value: unknown): value is ReducedPerson =>
  isRecord(value) && text(value['identityVersion']) !== null && !('username' in value);

/** Le COMPTE d'abord, comme `personOf` : l'`id` d'un auteur de message est celui de son participant, que `users.identities` ne connaît pas (#26643). */
const refOf = (person: Loose, fallbackId: unknown): IdentityRef | null => {
  const id = text(person['userId']) ?? text(person['id']) ?? text(fallbackId);
  const identityVersion = text(person['identityVersion']);
  return id === null || identityVersion === null ? null : { id, identityVersion };
};

type ListRowShape = { readonly participants?: unknown; readonly lastMessage?: unknown };

const participantsOf = (row: ListRowShape): readonly unknown[] => (Array.isArray(row.participants) ? row.participants : []);
const senderOf = (row: ListRowShape): unknown => (isRecord(row.lastMessage) ? row.lastMessage['sender'] : undefined);

function rowRefs(row: ListRowShape): readonly IdentityRef[] {
  const accounts = participantsOf(row).flatMap((participant) => {
    if (!isRecord(participant) || !isReduced(participant['user'])) return [];
    const ref = refOf(participant['user'], participant['userId']);
    return ref === null ? [] : [ref];
  });
  const sender = senderOf(row);
  const senderRef = isReduced(sender) ? refOf(sender, undefined) : null;
  return senderRef === null ? accounts : [...accounts, senderRef];
}

/** Les personnes réduites d'une page de `GET /conversations` : comptes des participants et auteur du dernier message. */
export function identityRefsOfListRows(rows: readonly ListRowShape[]): readonly IdentityRef[] {
  return rows.flatMap(rowRefs);
}

type Lookup = Pick<KnownPeopleStore, 'person'>;

export type HydratedRows<R> = { readonly rows: readonly R[]; readonly unresolved: readonly string[] };

const resolvedEntry = (lookup: Lookup, ref: IdentityRef | null) => {
  if (ref === null) return null;
  const entry = lookup.person(ref.id);
  return entry !== null && entry.identityVersion === ref.identityVersion ? entry : null;
};

const decorOf = (ring: ServedProfileDecorItem | null) => (ring === null ? {} : { profileDecor: { avatarRing: ring } });

function hydratedParticipant(participant: unknown, lookup: Lookup, unresolved: string[]): unknown {
  if (!isRecord(participant) || !isReduced(participant['user'])) return participant;
  const account = participant['user'];
  const ref = refOf(account, participant['userId']);
  const entry = resolvedEntry(lookup, ref);
  if (entry === null) {
    if (ref !== null) unresolved.push(ref.id);
    return participant;
  }
  const { profileDecor: _ignored, ...rest } = participant;
  return {
    ...rest,
    displayName: 'displayName' in participant ? participant['displayName'] : entry.displayName,
    avatar: 'avatar' in participant ? participant['avatar'] : entry.avatar,
    ...decorOf(entry.ring),
    user: { ...account, username: entry.username, displayName: entry.displayName, avatar: entry.avatar },
  };
}

function hydratedSender(sender: unknown, lookup: Lookup, unresolved: string[]): unknown {
  if (!isReduced(sender)) return sender;
  const ref = refOf(sender, undefined);
  const entry = resolvedEntry(lookup, ref);
  if (entry === null) {
    if (ref !== null) unresolved.push(ref.id);
    return sender;
  }
  return { ...sender, username: entry.username, displayName: entry.displayName, avatar: entry.avatar, ...decorOf(entry.ring) };
}

/**
 * Les lignes réduites rendues entières depuis le cache. `unresolved` nomme les
 * personnes que le cache n'a pas dans leur version : la ligne les garde
 * réduites, et l'appelant relit la page sans la capacité plutôt que de les
 * dessiner sans nom.
 */
export function hydratedListRows<R extends ListRowShape>(rows: readonly R[], lookup: Lookup): HydratedRows<R> {
  const unresolved: string[] = [];
  const hydrated = rows.map((row) => {
    if (rowRefs(row).length === 0) return row;
    const sender = senderOf(row);
    return {
      ...row,
      ...(Array.isArray(row.participants) ? { participants: row.participants.map((participant) => hydratedParticipant(participant, lookup, unresolved)) } : {}),
      ...(isReduced(sender) && isRecord(row.lastMessage) ? { lastMessage: { ...row.lastMessage, sender: hydratedSender(sender, lookup, unresolved) } } : {}),
    } as R;
  });
  return { rows: hydrated, unresolved: [...new Set(unresolved)] };
}

type MessageRowShape = { readonly sender?: unknown };

/** Les auteurs réduits d'une page de `GET …/messages`. */
export function identityRefsOfMessages(rows: readonly MessageRowShape[]): readonly IdentityRef[] {
  return rows.flatMap(({ sender }) => {
    const ref = isReduced(sender) ? refOf(sender, undefined) : null;
    return ref === null ? [] : [ref];
  });
}

/** Les mêmes messages, chaque auteur réduit complété depuis le cache ; un message servi entier reste le MÊME objet. */
export function hydratedMessages<R extends MessageRowShape>(rows: readonly R[], lookup: Lookup): HydratedRows<R> {
  const unresolved: string[] = [];
  const hydrated = rows.map((row) => (isReduced(row.sender) ? ({ ...row, sender: hydratedSender(row.sender, lookup, unresolved) } as R) : row));
  return { rows: hydrated, unresolved: [...new Set(unresolved)] };
}
