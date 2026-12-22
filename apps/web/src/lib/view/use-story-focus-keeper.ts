import { useCallback, useRef } from 'react';

/**
 * **LA STORY PASSE, LE FOCUS RESTE DANS LE LECTEUR** (#25828) — iOS garde le
 * rail d'une story à l'autre, et VoiceOver avec lui le bouton qu'il lisait
 * (`StoryActionSidebarView`, jamais réidentifié par story). Le rail web reste
 * monté lui aussi (`use-story-action-rail.ts`) ; ce qui PART quand même — une
 * action que la story suivante n'offre pas, un contrôle de l'en-tête qui change
 * — ne doit pas rendre le focus à la page. Le lecteur suit l'élément focalisé ;
 * quand il quitte le DOM, le focus passe à l'action ÉQUIVALENTE
 * (`data-story-action`) si elle existe, sinon au lecteur lui-même.
 *
 * iOS ne met PAS la story en pause quand VoiceOver arrive sur le rail : il
 * annonce seulement le changement de diapo (`StoryViewerView.swift`, U6). Le
 * web ne la fige donc pas non plus au focus.
 */

const actionOf = (element: Element): string | null => element.closest('[data-story-action]')?.getAttribute('data-story-action') ?? null;

const lost = (): boolean => document.activeElement === null || document.activeElement === document.body;

const equivalentIn = (reader: HTMLElement, action: string | null): HTMLElement | null => {
  if (action === null) return null;
  const host = reader.querySelector<HTMLElement>(`[data-story-action="${CSS.escape(action)}"]`);
  if (host === null) return null;
  return host.matches('button, [tabindex]') ? host : host.querySelector<HTMLElement>('button, [tabindex]');
};

function watch(reader: HTMLElement): () => void {
  const held: { element: Element | null; action: string | null } = { element: null, action: null };
  const remember = (event: FocusEvent) => {
    if (!(event.target instanceof Element) || event.target === reader) return;
    held.element = event.target;
    held.action = actionOf(event.target);
  };
  const observer = new MutationObserver(() => {
    const element = held.element;
    if (element === null || element.isConnected || !lost()) return;
    held.element = null;
    (equivalentIn(reader, held.action) ?? reader).focus({ preventScroll: true });
  });
  reader.addEventListener('focusin', remember);
  observer.observe(reader, { childList: true, subtree: true });
  return () => {
    reader.removeEventListener('focusin', remember);
    observer.disconnect();
  };
}

/** La prise du lecteur (`ref`), posée sur un conteneur focalisable (`tabIndex={-1}`). */
export function useStoryFocusKeeper(): (node: HTMLElement | null) => void {
  const release = useRef<(() => void) | null>(null);
  return useCallback((node: HTMLElement | null) => {
    release.current?.();
    release.current = node === null ? null : watch(node);
  }, []);
}
