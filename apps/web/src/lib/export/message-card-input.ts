import { paintedName, type CardIdentity } from './imager-identity';
import { paintedKind, type CardKind } from './imager-kind';
import type { MessageCardFormat } from './message-card-format';
import type { MessageCardInput, MessageCardPart, MessageCardThreadLine } from './message-card-layout';
import type { CardMedia } from './message-card-media';
import type { CardMediaAuthor, MessageCardSubject, MessageCardSubjectPart } from './message-card-subject';

/**
 * La carte telle que le format la demande — un titre absent ou vide n'est
 * jamais « affiché ». Chaque auteur passe par `paintedName`, sous le traitement
 * de SON bloc (`imager-identity.ts`) : au-delà d'ici, un nom masqué n'existe
 * plus. Le filigrane, lui, garde toujours le pseudo de qui exporte.
 *
 * L'AUTEUR D'UN MÉDIA (#9236) suit le bloc auquel le média appartient. Le média
 * CHOISI voyage par son rang (`featured`, un état de la feuille, jamais du format).
 */
export function messageCardInputOf(params: {
  readonly subject: MessageCardSubject;
  readonly format: MessageCardFormat;
  readonly handle: string | null;
  readonly conversationTitle: string | null;
  readonly anonymousLabel: string;
  /** Le mot d'un type de contenu — absent : la pastille n'a que son icône. */
  readonly kindLabel?: (kind: CardKind) => string;
  readonly formatDate: (date: Date) => string;
  /** L'heure d'un message, rédigée — absente : aucune heure n'est peinte. */
  readonly formatTime?: (date: Date) => string;
  /** L'identifiant du visuel que « une seule » et « en fond » montrent — absent : le premier. */
  readonly featured?: string | null;
}): MessageCardInput {
  const { subject, format } = params;
  const nameOf = (name: string, handle: string | null, identity: CardIdentity) => paintedName({ name, handle }, identity, params.anonymousLabel);
  const identityOf = (quoted: boolean): CardIdentity => (quoted ? format.quotedIdentity : format.replyIdentity);
  const credited = (card: CardMedia, author: CardMediaAuthor | null | undefined): CardMedia => {
    if (!format.showsMediaAuthor || card.kind === 'audio' || author === null || author === undefined) return card;
    const name = nameOf(author.name, author.handle, identityOf(author.quoted));
    return name === null ? card : { ...card, credit: name.text, ...(name.mask === null ? {} : { creditMask: name.mask }) };
  };
  const featured = params.featured === undefined || params.featured === null ? -1 : subject.media.findIndex((item) => item.id === params.featured);
  const heroRank = subject.media.findIndex((item) => item.hero === true);
  const time = (date: Date | null) => (format.showTimes && date !== null && params.formatTime !== undefined ? params.formatTime(date) : null);
  const part = (source: MessageCardSubjectPart, identity: CardIdentity, at: Date | null): MessageCardPart => {
    const name = nameOf(source.author, source.handle, identity);
    return { author: name?.text ?? '', ...(name === null || name.mask === null ? {} : { mask: name.mask }), text: source.text, time: time(at) };
  };
  /* Le fil d'un commentaire (#13922) : le bloc garde son titre, chaque ligne se nomme sous le traitement de son bloc — la réponse visée sous celui de la réponse, les autres sous celui de la citation. */
  const replyPart = (source: MessageCardSubjectPart): MessageCardPart => {
    if (source.thread === undefined || source.thread.length === 0) return part(source, format.replyIdentity, subject.sentAt);
    const thread = source.thread.map((line): MessageCardThreadLine => {
      const name = line.author === null ? null : nameOf(line.author, line.handle, identityOf(!line.isReply));
      if (name === null) return { text: line.text, level: line.level };
      /* Une ligne dont le lien se peint à part peut rester sans mots : son nom la dit encore. */
      const text = line.text.trim() === '' ? name.text : `${name.text} : ${line.text}`;
      return { text, level: line.level, ...(name.mask === null ? {} : { mask: { kind: name.mask, length: name.text.length } }) };
    });
    return { author: source.author, text: thread.map((line) => line.text).join('\n'), time: time(subject.sentAt), thread };
  };
  const badge = paintedKind(subject.kind ?? null, format.kindBadge);
  return {
    quoted: subject.quoted === null ? null : part(subject.quoted, format.quotedIdentity, subject.quotedAt),
    reply: replyPart(subject.reply),
    handle: params.handle,
    template: format.template,
    title: format.showConversationTitle ? params.conversationTitle : null,
    date: format.showDate ? params.formatDate(subject.sentAt) : null,
    ...(badge === null ? {} : { kind: { kind: badge.kind, icon: badge.icon || params.kindLabel === undefined, label: badge.label ? (params.kindLabel?.(badge.kind) ?? null) : null } }),
    aspect: format.aspect,
    frame: { header: format.header, authors: format.authorsAt, tilt: format.tilt },
    media: subject.media.map((item) => (item.hero === true ? item.card : credited(item.card, item.author))),
    heroMedia: heroRank === -1 ? null : heroRank,
    mediaLayout: format.mediaLayout,
    mediaArrangement: format.mediaArrangement,
    featuredMedia: featured === -1 ? null : featured,
    audioStyle: format.audioStyle,
    decor: format.decor,
    /* Les réponses jointes (#8734) sont des « autres » : elles se nomment comme la citation. */
    ...(subject.followUps === undefined ? {} : { followUps: subject.followUps.map((follow) => part(follow, format.quotedIdentity, null)) }),
  };
}
