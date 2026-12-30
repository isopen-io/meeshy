import { PACK_LIMITS, PACK_PRICE_MAX } from '@meeshy/shared/types/content-pack';

import type { AdminLanguage } from '@/lib/i18n-admin-catalog';

/**
 * **LES TEXTES DE LA MODÉRATION DES PACKS COMMUNAUTAIRES** (#12382) — chargés
 * avec le bloc, à la demande, et non dans le catalogue d'administration. Les
 * quatre langues de l'administration.
 */
const fr = {
  'title': "Modération des packs",
  'hint': "Les packs proposés par la communauté attendent ici, domaine par domaine. Publier un pack d’apparence sans prix le rend gratuit ; son auteur ne fixe jamais le prix.",
  'domain.sticker': "Stickers",
  'domain.wallpaper': "Fonds de conversation",
  'domain.avatar-ring': "Contours d’avatar",
  'domain.banner': "Bannières de profil",
  'pendingEmpty': "Aucun pack en attente.",
  'by': "Par {author}",
  'items.one': "{count} élément",
  'items.other': "{count} éléments",
  'preview': "Voir le contenu",
  'preview.failed': "Le contenu n’a pas pu être lu.",
  'field.note': "Mot à l’auteur",
  'field.price': "Prix en Meeshes (vide : gratuit)",
  'approve': "Publier",
  'reject': "Refuser",
  'done.approved': "Pack publié.",
  'done.rejected': "Pack refusé.",
  'confirm.reject.title': "Refuser « {name} » ?",
  'confirm.reject.body': "La proposition quitte la file ; son auteur reçoit votre mot.",
  'refusal.invalid': "Le prix va de {min} à {max} Meeshes, et le mot tient en {note} caractères.",
  'refusal.self-review': "Vous ne pouvez pas trancher votre propre proposition.",
  'refusal.publication-refused': "Un fichier de ce pack est refusé à la publication : il reste en attente.",
  'refusal.not-found': "Ce pack n’attend plus de décision.",
  'refusal.forbidden': "Ce geste demande le droit de modérer.",
  'refusal.failed': "Le geste n’a pas abouti. Réessayez.",
  'load.failed': "La file n’a pas pu être lue.",
} as const;

export type CommunityPacksModerationTextKey = keyof typeof fr;

type Texts = Readonly<Record<CommunityPacksModerationTextKey, string>>;

const en = {
  'title': "Pack moderation",
  'hint': "Packs submitted by the community wait here, one queue per kind. Publishing an appearance pack without a price makes it free; its author never sets the price.",
  'domain.sticker': "Stickers",
  'domain.wallpaper': "Chat backgrounds",
  'domain.avatar-ring': "Avatar rings",
  'domain.banner': "Profile banners",
  'pendingEmpty': "No pack pending.",
  'by': "By {author}",
  'items.one': "{count} item",
  'items.other': "{count} items",
  'preview': "View the content",
  'preview.failed': "The content could not be read.",
  'field.note': "Note to the author",
  'field.price': "Price in Meeshes (empty: free)",
  'approve': "Publish",
  'reject': "Reject",
  'done.approved': "Pack published.",
  'done.rejected': "Pack rejected.",
  'confirm.reject.title': "Reject “{name}”?",
  'confirm.reject.body': "The submission leaves the queue; its author receives your note.",
  'refusal.invalid': "The price goes from {min} to {max} Meeshes, and the note fits in {note} characters.",
  'refusal.self-review': "You cannot decide on your own submission.",
  'refusal.publication-refused': "A file in this pack was refused at publication: it stays pending.",
  'refusal.not-found': "This pack is no longer awaiting a decision.",
  'refusal.forbidden': "This action requires the right to moderate.",
  'refusal.failed': "The action failed. Try again.",
  'load.failed': "The queue could not be read.",
} satisfies Texts;

const es = {
  'title': "Moderación de paquetes",
  'hint': "Los paquetes propuestos por la comunidad esperan aquí, una cola por tipo. Publicar un paquete de apariencia sin precio lo hace gratuito; su autor nunca fija el precio.",
  'domain.sticker': "Stickers",
  'domain.wallpaper': "Fondos de conversación",
  'domain.avatar-ring': "Contornos de avatar",
  'domain.banner': "Banners de perfil",
  'pendingEmpty': "Ningún paquete pendiente.",
  'by': "De {author}",
  'items.one': "{count} elemento",
  'items.other': "{count} elementos",
  'preview': "Ver el contenido",
  'preview.failed': "No se pudo leer el contenido.",
  'field.note': "Nota al autor",
  'field.price': "Precio en Meeshes (vacío: gratis)",
  'approve': "Publicar",
  'reject': "Rechazar",
  'done.approved': "Paquete publicado.",
  'done.rejected': "Paquete rechazado.",
  'confirm.reject.title': "¿Rechazar «{name}»?",
  'confirm.reject.body': "La propuesta sale de la cola; su autor recibe su nota.",
  'refusal.invalid': "El precio va de {min} a {max} Meeshes y la nota cabe en {note} caracteres.",
  'refusal.self-review': "No puede decidir sobre su propia propuesta.",
  'refusal.publication-refused': "Un archivo de este paquete fue rechazado al publicar: sigue pendiente.",
  'refusal.not-found': "Este paquete ya no espera una decisión.",
  'refusal.forbidden': "Esta acción requiere el derecho de moderar.",
  'refusal.failed': "La acción no se completó. Inténtelo de nuevo.",
  'load.failed': "No se pudo leer la cola.",
} satisfies Texts;

const pt = {
  'title': "Moderação de pacotes",
  'hint': "Os pacotes propostos pela comunidade esperam aqui, uma fila por tipo. Publicar um pacote de aparência sem preço o torna gratuito; o autor nunca define o preço.",
  'domain.sticker': "Figurinhas",
  'domain.wallpaper': "Fundos de conversa",
  'domain.avatar-ring': "Contornos de avatar",
  'domain.banner': "Banners de perfil",
  'pendingEmpty': "Nenhum pacote pendente.",
  'by': "Por {author}",
  'items.one': "{count} item",
  'items.other': "{count} itens",
  'preview': "Ver o conteúdo",
  'preview.failed': "Não foi possível ler o conteúdo.",
  'field.note': "Nota ao autor",
  'field.price': "Preço em Meeshes (vazio: grátis)",
  'approve': "Publicar",
  'reject': "Recusar",
  'done.approved': "Pacote publicado.",
  'done.rejected': "Pacote recusado.",
  'confirm.reject.title': "Recusar «{name}»?",
  'confirm.reject.body': "A proposta sai da fila; o autor recebe a sua nota.",
  'refusal.invalid': "O preço vai de {min} a {max} Meeshes, e a nota cabe em {note} caracteres.",
  'refusal.self-review': "Você não pode decidir sobre a sua própria proposta.",
  'refusal.publication-refused': "Um arquivo deste pacote foi recusado na publicação: ele continua pendente.",
  'refusal.not-found': "Este pacote não espera mais uma decisão.",
  'refusal.forbidden': "Esta ação exige o direito de moderar.",
  'refusal.failed': "A ação falhou. Tente novamente.",
  'load.failed': "Não foi possível ler a fila.",
} satisfies Texts;

const TEXTS: Readonly<Record<AdminLanguage, Texts>> = { fr, en, es, pt };

const PLACEHOLDER = /\{(\w+)\}/g;

export function communityPacksModerationText(language: AdminLanguage, key: CommunityPacksModerationTextKey, params: Readonly<Record<string, string>> = {}): string {
  const number = new Intl.NumberFormat(language);
  const known: Readonly<Record<string, string>> = { min: '1', max: number.format(PACK_PRICE_MAX), note: number.format(PACK_LIMITS.maxReviewNoteLength), ...params };
  return TEXTS[language][key].replace(PLACEHOLDER, (whole, name: string) => known[name] ?? whole);
}

export const communityPackItemCountText = (language: AdminLanguage, count: number): string =>
  communityPacksModerationText(language, new Intl.PluralRules(language).select(count) === 'one' ? 'items.one' : 'items.other', { count: new Intl.NumberFormat(language).format(count) });

/** Témoins seulement. */
export const communityPacksModerationTextKeysOf = (language: AdminLanguage): readonly string[] => Object.keys(TEXTS[language]);
