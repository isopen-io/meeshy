import type { InterfaceLanguage } from '@/lib/interface-language';

/**
 * `gallery` : la galerie de la coque a dit que le média y est. `app` : Meeshy
 * l'a déjà livré depuis ce navigateur, qui ne sait pas ce qui reste sur le
 * disque.
 */
export type SaveAgainPlace = 'gallery' | 'app';
/** `unasked` : la question n'a pas pu se charger ; l'appelant tranche. */
export type SaveAgainAnswer = 'copy' | 'keep' | 'unasked';

/**
 * LES MOTS DE LA QUESTION « ENREGISTRER UNE COPIE ? » (#25951) — `gallery`
 * reprend Android (`strings_deja_dans_le_telephone_25143.xml`) mot pour mot.
 * `app` ne parle que de ce que Meeshy a fait. Arrivent avec le dialogue, hors
 * du catalogue d'interface, qui est à son plafond.
 */
type SaveAgainCopy = Readonly<Record<SaveAgainPlace, { readonly title: string; readonly body: string }>> & { readonly confirm: string; readonly cancel: string };

export const SAVE_AGAIN_COPY: Readonly<Record<InterfaceLanguage, SaveAgainCopy>> = {
  fr: {
    gallery: { title: 'Déjà dans votre téléphone', body: 'Ce média est déjà dans votre galerie. Rien n’a été ajouté.' },
    app: { title: 'Déjà enregistré', body: 'Vous avez déjà enregistré ce média depuis Meeshy. Rien n’a été ajouté.' },
    confirm: 'Enregistrer une copie',
    cancel: 'Annuler',
  },
  en: {
    gallery: { title: 'Already on your phone', body: 'This media is already in your gallery. Nothing was added.' },
    app: { title: 'Already saved', body: 'You already saved this media from Meeshy. Nothing was added.' },
    confirm: 'Save a copy',
    cancel: 'Cancel',
  },
  es: {
    gallery: { title: 'Ya está en tu teléfono', body: 'Este contenido ya está en tu galería. No se añadió nada.' },
    app: { title: 'Ya guardado', body: 'Ya guardaste este contenido desde Meeshy. No se añadió nada.' },
    confirm: 'Guardar una copia',
    cancel: 'Cancelar',
  },
  pt: {
    gallery: { title: 'Já está no seu telefone', body: 'Esta mídia já está na sua galeria. Nada foi adicionado.' },
    app: { title: 'Já salvo', body: 'Você já salvou esta mídia pelo Meeshy. Nada foi adicionado.' },
    confirm: 'Salvar uma cópia',
    cancel: 'Cancelar',
  },
  de: {
    gallery: { title: 'Bereits auf deinem Telefon', body: 'Dieses Medium ist bereits in deiner Galerie. Es wurde nichts hinzugefügt.' },
    app: { title: 'Bereits gespeichert', body: 'Du hast dieses Medium bereits aus Meeshy gespeichert. Es wurde nichts hinzugefügt.' },
    confirm: 'Kopie speichern',
    cancel: 'Abbrechen',
  },
  it: {
    gallery: { title: 'Già nel tuo telefono', body: 'Questo contenuto è già nella tua galleria. Non è stato aggiunto nulla.' },
    app: { title: 'Già salvato', body: 'Hai già salvato questo contenuto da Meeshy. Non è stato aggiunto nulla.' },
    confirm: 'Salva una copia',
    cancel: 'Annulla',
  },
  ar: {
    gallery: { title: 'موجود بالفعل في هاتفك', body: 'هذا الملف موجود بالفعل في معرضك. لم تتم إضافة أي شيء.' },
    app: { title: 'محفوظ مسبقًا', body: 'سبق أن حفظت هذا الملف من Meeshy. لم تتم إضافة أي شيء.' },
    confirm: 'حفظ نسخة',
    cancel: 'إلغاء',
  },
};
