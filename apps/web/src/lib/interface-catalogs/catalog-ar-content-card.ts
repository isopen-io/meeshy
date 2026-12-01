import type { ContentCardCatalogSlice } from './catalog-fr-content-card';

/** La carte d'un contenu (#19334) — voir `catalog-fr-content-card.ts`. */
const arContentCard = {
  'content.card.loading': 'جارٍ تحميل المحتوى',
  'content.card.unavailable': 'هذا المحتوى لم يعد متاحًا',
  'content.card.copyLink': 'نسخ الرابط',
  'content.card.open': 'فتح',
  'content.card.of.post': 'منشور {author}',
  'content.card.of.story': 'قصة {author}',
  'content.card.slideshow': 'عرض شرائح',
  'content.card.slideshow.page': 'الصفحة {index} من {count}',
  'content.card.like': 'إعجاب',
  'content.card.favorite': 'المفضلة',
  'content.card.viewed': 'شاهدتَه',
  'content.card.viewers': 'عرض من شاهده',
} satisfies ContentCardCatalogSlice;

export default arContentCard;
