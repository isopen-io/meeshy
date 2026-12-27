import { lazy, Suspense, useState } from 'react';

import { translate } from '@/lib/i18n-catalog';
import { currentInterfaceLanguage } from '@/lib/interface-language';
import type { ComposeLanguage } from '@/lib/view/use-compose-language';

import { ComposerLanguagePill } from './composer-language-pill';

const LanguageSheet = lazy(() => import('./language-sheet').then((m) => ({ default: m.LanguageSheet })));

/** La feuille « Langue d'écriture » d'une saisie (#26317) : le choix fait ici tient tant que la saisie reste ouverte. */
export function ComposeLanguageSheet({ compose, onClose }: { readonly compose: Pick<ComposeLanguage, 'language' | 'choose'>; readonly onClose: () => void }) {
  return (
    <Suspense fallback={null}>
      <LanguageSheet
        title={translate(currentInterfaceLanguage(), 'languageSheet.title.write')}
        selected={compose.language}
        onSelect={(code) => {
          compose.choose(code);
          onClose();
        }}
        onClose={onClose}
      />
    </Suspense>
  );
}

/** La pastille de langue d'une saisie et sa feuille (#26317). L'hôte ne la pose que s'il y a un texte ou un audio. */
export function ComposeLanguageControl({ compose }: { readonly compose: Pick<ComposeLanguage, 'language' | 'choose'> }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <>
      <ComposerLanguagePill code={compose.language} onOpen={() => setOpen(true)} />
      {isOpen ? <ComposeLanguageSheet compose={compose} onClose={() => setOpen(false)} /> : null}
    </>
  );
}
