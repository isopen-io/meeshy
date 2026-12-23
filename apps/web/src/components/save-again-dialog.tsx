import { createRoot } from 'react-dom/client';

import { currentInterfaceLanguage } from '@/lib/interface-language';
import { SAVE_AGAIN_COPY, type SaveAgainAnswer, type SaveAgainPlace } from '@/lib/media/save-again-copy';

import { ConfirmDialog } from './confirm-dialog';

/**
 * « ENREGISTRER UNE COPIE ? » (#25951) — jumelle de la feuille « déjà dans
 * votre téléphone » d'Android et d'iOS (#25143), sans « Voir » : la page ne
 * sait pas ouvrir la galerie.
 *
 * La question se monte elle-même, à la demande : `savePiece` est appelée par la
 * visionneuse, le menu d'une pièce et la feuille d'envoi, et `<dialog>` passe
 * au-dessus d'elles où qu'il soit dans la page. Un hôte permanent demanderait
 * un magasin partagé, que chaque ouverture de l'application préchargerait.
 */
export function askSaveAgain(place: SaveAgainPlace): Promise<Exclude<SaveAgainAnswer, 'unasked'>> {
  const copy = SAVE_AGAIN_COPY[currentInterfaceLanguage()];
  const container = document.body.appendChild(document.createElement('div'));
  const root = createRoot(container);
  return new Promise<Exclude<SaveAgainAnswer, 'unasked'>>((resolve) => {
    root.render(
      <ConfirmDialog
        name="save-again"
        title={copy[place].title}
        body={copy[place].body}
        cancelLabel={copy.cancel}
        confirmLabel={copy.confirm}
        tone="default"
        onConfirm={() => resolve('copy')}
        onCancel={() => resolve('keep')}
      />,
    );
  }).finally(() => {
    root.unmount();
    container.remove();
  });
}
