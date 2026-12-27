import { patchPrototypes, type RendrePrototype } from '@/test-support/prototype-patch';

/**
 * Stubbe `HTMLMediaElement.prototype` pour les témoins dont la page vidéo
 * active appelle `play()` dès le montage, avant tout stub d'élément possible :
 * `play` émet `play` et rend une promesse résolue, `pause` émet `pause`,
 * `load` émet `emptied`. Le `rendre` retourné rend les trois descripteurs
 * d'origine (#21718, #24561) — à appeler dans l'`afterAll` du témoin.
 */
export const stubMediaElementEvents = (): RendrePrototype => {
  const proto = HTMLMediaElement.prototype;
  return patchPrototypes([
    [proto, 'play', {
      value: function play(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('play'));
        return Promise.resolve();
      },
    }],
    [proto, 'pause', {
      value: function pause(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('pause'));
      },
    }],
    [proto, 'load', {
      value: function load(this: HTMLMediaElement) {
        this.dispatchEvent(new Event('emptied'));
      },
    }],
  ]);
};
