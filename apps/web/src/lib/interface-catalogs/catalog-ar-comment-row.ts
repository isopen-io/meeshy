import type { CommentRowCatalogSlice } from './catalog-fr-comment-row';

/** La rangée de commentaire et ses gestes (#7135, #8583) — tranche du catalogue, miroir de `catalog-fr-comment-row.ts`. */
const arCommentRow = {
  'comments.action.like': 'أعجبني',
  'comments.action.unlike': 'لم يعد يعجبني',
  'comments.reaction.laugh': 'يضحكني',
  'comments.reaction.thumbs_up': 'إعجاب',
  'comments.reaction.meh': 'لا بأس',
  'comments.reaction.thumbs_down': 'عدم إعجاب',
  'comments.action.edit': 'تعديل',
  'comments.action.delete': 'حذف',
  'comments.edit.label': 'تعديل التعليق',
  'comments.edit.save': 'حفظ',
  'comments.edit.cancel': 'إلغاء',
  'comments.action.reply': 'رد',
  'comments.reply.to': 'الرد على {name}',
  'comments.reply.cancel': 'إلغاء الرد',
  'comments.composer.fold': 'طيّ حقل التعليق',
  'comments.composer.unfold': 'إظهار حقل التعليق',
  'comments.composer.attach': 'إرفاق صورة أو فيديو أو صوت',
  'comments.composer.voice': 'تسجيل تعليق صوتي',
  'comments.media.upload_failed': 'تعذّر إرسال المرفق.',
  'comments.media.unsupported': '«{name}»: التعليق لا يحمل سوى الصور والفيديوهات والأصوات.',
  'comments.media.limit': 'لا يمكن إرفاق أكثر من {count} مرفقات بالتعليق.',
  'comments.replies.show': 'عرض الردود ({count})',
  'comments.replies.hide': 'إخفاء الردود',
  'comments.replies.more': 'عرض المزيد من الردود',
  'comments.replies.error': 'تعذر تحميل الردود',
  'comments.replies.label': 'الردود على {name}',
  'comments.action.image_with_replies': 'تحويل إلى صورة مع الردود',
  'comments.report.title': 'الإبلاغ عن هذا التعليق',
} satisfies CommentRowCatalogSlice;

export default arCommentRow;
