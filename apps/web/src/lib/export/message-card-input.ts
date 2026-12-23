import type { MessageCardFormat } from './message-card-format';
import type { MessageCardInput, MessageCardPart } from './message-card-layout';
import type { CardMedia } from './message-card-media';
import type { CardMediaAuthor, MessageCardSubject, MessageCardSubjectPart } from './message-card-subject';

/**
 * La carte telle que le format la demande — un titre absent ou vide n'est
 * jamais « affiché ». L'auteur d'un bloc est, dans cet ordre : « Anonyme » si
 * on l'a voulu, son PSEUDO (« @awa ») si on le préfère au nom affiché et qu'on
 * le connaît, sinon son nom. Le filigrane, lui, garde toujours le pseudo de qui
 * exporte.
 *
 * L'AUTEUR D'UN MÉDIA (#9236) se nomme de la même façon quand « Auteur du
 * média » est demandé : anonyme avec son bloc (un média cité avec la citation,
 * les autres avec la réponse), son pseudo au choix. Le média CHOISI voyage par
 * son rang (`featured`, un état de la feuille, jamais du format).
 */
export function messageCardInputOf(params: {
  readonly subject: MessageCardSubject;
  readonly format: MessageCardFormat;
  readonly handle: string | null;
  readonly conversationTitle: string | null;
  readonly anonymousLabel: string;
  readonly formatDate: (date: Date) => string;
  /** L'heure d'un message, rédigée — absente : aucune heure n'est peinte. */
  readonly formatTime?: (date: Date) => string;
  /** L'identifiant du visuel que « une seule » et « en fond » montrent — absent : le premier. */
  readonly featured?: string | null;
}): MessageCardInput {
  const { subject, format } = params;
  const creditOf = (author: CardMediaAuthor): string => {
    if (author.quoted ? format.anonymizeQuoted : format.anonymizeReply) return params.anonymousLabel;
    return format.usePseudonyms && author.handle !== null ? `@${author.handle}` : author.name;
  };
  const credited = (card: CardMedia, author: CardMediaAuthor | null | undefined): CardMedia =>
    !format.showsMediaAuthor || card.kind === 'audio' || author === null || author === undefined ? card : { ...card, credit: creditOf(author) };
  const featured = params.featured === undefined || params.featured === null ? -1 : subject.media.findIndex((item) => item.id === params.featured);
  const heroRank = subject.media.findIndex((item) => item.hero === true);
  const time = (date: Date | null) => (format.showTimes && date !== null && params.formatTime !== undefined ? params.formatTime(date) : null);
  const nameOf = (author: string, handle: string | null, anonymized: boolean): string =>
    anonymized ? params.anonymousLabel : format.usePseudonyms && handle !== null ? `@${handle}` : author;
  const part = (source: MessageCardSubjectPart, anonymized: boolean, at: Date | null): MessageCardPart => ({
    author: nameOf(source.author, source.handle, anonymized),
    text: source.text,
    time: time(at),
  });
  /* Le fil d'un commentaire (#13922) : le bloc garde son titre, chaque ligne se nomme sous l'anonymat de son bloc — la réponse visée sous celui de la réponse, les autres sous celui de la citation. */
  const replyPart = (source: MessageCardSubjectPart): MessageCardPart => {
    if (source.thread === undefined || source.thread.length === 0) return part(source, format.anonymizeReply, subject.sentAt);
    const thread = source.thread.map((line) => {
      if (line.author === null) return { text: line.text, level: line.level };
      const name = nameOf(line.author, line.handle, line.isReply ? format.anonymizeReply : format.anonymizeQuoted);
      /* Une ligne dont le lien se peint à part peut rester sans mots : son nom la dit encore. */
      return { text: line.text.trim() === '' ? name : `${name} : ${line.text}`, level: line.level };
    });
    return { author: source.author, text: thread.map((line) => line.text).join('\n'), time: time(subject.sentAt), thread };
  };
  return {
    quoted: subject.quoted === null ? null : part(subject.quoted, format.anonymizeQuoted, subject.quotedAt),
    reply: replyPart(subject.reply),
    handle: params.handle,
    template: format.template,
    title: format.showConversationTitle ? params.conversationTitle : null,
    date: format.showDate ? params.formatDate(subject.sentAt) : null,
    showAuthors: format.showAuthors,
    aspect: format.aspect,
    frame: { header: format.header, authors: format.authorsAt, tilt: format.tilt },
    media: subject.media.map((item) => (item.hero === true ? item.card : credited(item.card, item.author))),
    heroMedia: heroRank === -1 ? null : heroRank,
    mediaLayout: format.mediaLayout,
    mediaArrangement: format.mediaArrangement,
    featuredMedia: featured === -1 ? null : featured,
    audioStyle: format.audioStyle,
    decor: format.decor,
    /* Les réponses jointes (#8734) sont des « autres » : l'anonymat de la citation les couvre. */
    ...(subject.followUps === undefined ? {} : { followUps: subject.followUps.map((follow) => part(follow, format.anonymizeQuoted, null)) }),
  };
}
