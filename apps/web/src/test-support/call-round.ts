/**
 * CE QUE LE ROND D'UN BOUTON D'APPEL MONTRE (#21990) — lu sur le bouton de verre du kit
 * (`MeeshyGlassButtonFace`) que `CallButton` pose dans son `<button>`, jamais sur une classe :
 * la tenue (disque dans une pilule, verre isolé, plein blanc, rouge, vert de confirmation), son
 * diamètre, et s'il porte un flou à lui. Les boutons qui dessinent encore le disque d'appel
 * (`glass-call-disc`) restent reconnus comme disques, et le verre d'appel (`glass-call`) comme
 * verre isolé.
 */
export type CallRoundTone = 'disc' | 'glass' | 'active' | 'danger' | 'confirm';

const TONE_OF_KIND: Readonly<Record<string, CallRoundTone>> = { soft: 'disc', normal: 'glass', active: 'active', destructive: 'danger', confirm: 'confirm' };

export const callRoundOf = (button: Element | null | undefined): HTMLElement | null => {
  if (button === null || button === undefined) return null;
  if (button.matches('.kit-btn')) return button as HTMLElement;
  return button.querySelector<HTMLElement>(':scope > .kit-btn');
};

export const callRoundTone = (button: Element | null | undefined): CallRoundTone | null => {
  const kind = callRoundOf(button)?.getAttribute('data-kit-btn-kind');
  return kind === null || kind === undefined ? null : (TONE_OF_KIND[kind] ?? null);
};

export const callRoundDiameter = (button: Element | null | undefined): string | null => callRoundOf(button)?.style.getPropertyValue('--kit-btn-d') ?? null;

export const callRoundBlurs = (button: Element | null | undefined): boolean => {
  const round = callRoundOf(button);
  return round !== null && round.getAttribute('data-kit-btn-glass') === 'neutral' && !round.hasAttribute('data-glass-nested');
};

export const callDiscOf = (button: Element): Element | null => {
  if (callRoundTone(button) === 'disc') return callRoundOf(button);
  return button.classList.contains('glass-call-disc') ? button : button.querySelector('.glass-call-disc');
};

/** La tenue du rond du bouton nommé `label` dans un rendu serveur (le premier bouton qui porte ce nom). */
export const callRoundToneInHtml = (html: string, label: string): CallRoundTone | null => {
  const at = html.indexOf(`aria-label="${label}"`);
  if (at < 0) return null;
  const end = html.indexOf('</button>', at);
  const markup = html.slice(at, end < 0 ? undefined : end);
  const kind = /data-kit-btn-kind="([a-z]+)"/.exec(markup)?.[1];
  if (kind !== undefined) return TONE_OF_KIND[kind] ?? null;
  return /^[^>]*class="glass-call[ "]/.test(markup) ? 'glass' : null;
};
