import type { CommentRowCatalogSlice } from './catalog-fr-comment-row';

/** La rangée de commentaire et ses gestes (#7135, #8583) — tranche du catalogue, miroir de `catalog-fr-comment-row.ts`. */
const ptCommentRow = {
  'comments.action.like': 'Gostei',
  'comments.action.unlike': 'Já não gosto',
  'comments.reaction.laugh': 'Faz-me rir',
  'comments.reaction.thumbs_up': 'Polegar para cima',
  'comments.reaction.meh': 'Mais ou menos',
  'comments.reaction.thumbs_down': 'Polegar para baixo',
  'comments.action.edit': 'Editar',
  'comments.action.delete': 'Eliminar',
  'comments.edit.label': 'Editar comentário',
  'comments.edit.save': 'Guardar',
  'comments.edit.cancel': 'Cancelar',
  'comments.action.reply': 'Responder',
  'comments.reply.to': 'Respondendo a {name}',
  'comments.reply.cancel': 'Cancelar resposta',
  'comments.composer.fold': 'Recolher o campo de comentário',
  'comments.composer.unfold': 'Mostrar o campo de comentário',
  'comments.composer.attach': 'Anexar uma foto, um vídeo ou um som',
  'comments.composer.voice': 'Gravar um comentário de voz',
  'comments.media.upload_failed': 'Não foi possível enviar o anexo.',
  'comments.media.unsupported': '«{name}»: um comentário só leva fotos, vídeos e sons.',
  'comments.media.limit': 'Não mais de {count} anexos por comentário.',
  'comments.replies.show': 'Ver respostas ({count})',
  'comments.replies.hide': 'Ocultar respostas',
  'comments.replies.more': 'Ver mais respostas',
  'comments.replies.error': 'Não foi possível carregar as respostas',
  'comments.replies.label': 'Respostas a {name}',
  'comments.action.image_with_replies': 'Criar imagem com as respostas',
  'comments.report.title': 'Denunciar este comentário',
} satisfies CommentRowCatalogSlice;

export default ptCommentRow;
