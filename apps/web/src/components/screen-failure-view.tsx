import type { InterfaceLanguage } from '@/lib/interface-language';
import { useOnline } from '@/lib/net/online';
import { hasNavigatedInApp } from '@/lib/router';

import { MeeshyStateBlock } from './kit/meeshy-state-block';

/* Ces mots vivent ici, pas au catalogue d'interface : son chargement fait
   partie de ce qui a pu échouer (`screenPrerequisite`, `route-table.tsx`). */
type Words = { readonly error: string; readonly errorHint: string; readonly offline: string; readonly offlineHint: string; readonly back: string };

export const SCREEN_FAILURE_WORDS: Readonly<Record<InterfaceLanguage, Words>> = {
  fr: { error: 'Cet écran n’a pas pu s’ouvrir', errorHint: 'Le reste de Meeshy fonctionne toujours.', offline: 'Hors ligne', offlineHint: 'Cet écran s’ouvrira au retour du réseau.', back: 'Retour' },
  en: { error: 'This screen could not open', errorHint: 'The rest of Meeshy still works.', offline: 'Offline', offlineHint: 'This screen will open when the connection is back.', back: 'Back' },
  es: { error: 'Esta pantalla no se ha podido abrir', errorHint: 'El resto de Meeshy sigue funcionando.', offline: 'Sin conexión', offlineHint: 'Esta pantalla se abrirá cuando vuelva la conexión.', back: 'Volver' },
  pt: { error: 'Não foi possível abrir esta tela', errorHint: 'O resto do Meeshy continua funcionando.', offline: 'Sem conexão', offlineHint: 'Esta tela será aberta quando a conexão voltar.', back: 'Voltar' },
  de: { error: 'Diese Ansicht konnte nicht geöffnet werden', errorHint: 'Der Rest von Meeshy funktioniert weiterhin.', offline: 'Offline', offlineHint: 'Diese Ansicht öffnet sich, sobald die Verbindung zurück ist.', back: 'Zurück' },
  it: { error: 'Impossibile aprire questa schermata', errorHint: 'Il resto di Meeshy funziona ancora.', offline: 'Offline', offlineHint: 'Questa schermata si aprirà quando tornerà la connessione.', back: 'Indietro' },
  ar: { error: 'تعذّر فتح هذه الشاشة', errorHint: 'ما زال باقي Meeshy يعمل.', offline: 'غير متصل', offlineHint: 'ستُفتح هذه الشاشة عند عودة الاتصال.', back: 'رجوع' },
};

export default function ScreenFailureView({ language, retryLabel, onRetry }: { readonly language: InterfaceLanguage; readonly retryLabel: string; readonly onRetry: () => void }) {
  const online = useOnline();
  const words = SCREEN_FAILURE_WORDS[language];
  return (
    <main id="contenu" className="grid min-h-[60dvh] place-items-center p-6">
      <MeeshyStateBlock
        kind={online ? 'error' : 'offline'}
        title={online ? words.error : words.offline}
        message={online ? words.errorHint : words.offlineHint}
        primary={{ title: retryLabel, perform: onRetry }}
        {...(hasNavigatedInApp() ? { secondary: { title: words.back, perform: () => window.history.back() } } : {})}
      />
    </main>
  );
}
