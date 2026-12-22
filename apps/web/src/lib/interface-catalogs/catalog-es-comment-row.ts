import type { CommentRowCatalogSlice } from './catalog-fr-comment-row';

/** La rangée de commentaire et ses gestes (#7135, #8583) — tranche du catalogue, miroir de `catalog-fr-comment-row.ts`. */
const esCommentRow = {
  'comments.action.like': 'Me gusta',
  'comments.action.unlike': 'Ya no me gusta',
  'comments.reaction.laugh': 'Me hace reír',
  'comments.reaction.thumbs_up': 'Pulgar arriba',
  'comments.reaction.meh': 'Ni fu ni fa',
  'comments.reaction.thumbs_down': 'Pulgar abajo',
  'comments.action.edit': 'Editar',
  'comments.action.delete': 'Eliminar',
  'comments.edit.label': 'Editar comentario',
  'comments.edit.save': 'Guardar',
  'comments.edit.cancel': 'Cancelar',
  'comments.action.reply': 'Responder',
  'comments.reply.to': 'Respondiendo a {name}',
  'comments.reply.cancel': 'Cancelar la respuesta',
  'comments.composer.fold': 'Plegar el campo de comentario',
  'comments.composer.unfold': 'Mostrar el campo de comentario',
  'comments.composer.attach': 'Adjuntar una foto, un vídeo o un sonido',
  'comments.composer.voice': 'Grabar un comentario de voz',
  'comments.media.upload_failed': 'No se pudo enviar el archivo adjunto.',
  'comments.media.unsupported': '«{name}»: un comentario solo admite fotos, vídeos y sonidos.',
  'comments.media.limit': 'No más de {count} archivos adjuntos por comentario.',
  'comments.replies.show': 'Ver respuestas ({count})',
  'comments.replies.hide': 'Ocultar respuestas',
  'comments.replies.more': 'Ver más respuestas',
  'comments.replies.error': 'No se pudieron cargar las respuestas',
  'comments.replies.label': 'Respuestas a {name}',
  'comments.action.image_with_replies': 'Crear imagen con las respuestas',
  'comments.report.title': 'Denunciar este comentario',
} satisfies CommentRowCatalogSlice;

export default esCommentRow;
