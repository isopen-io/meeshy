/**
 * UN FILM DE STICKER D'ESSAI (#22860) : le plus petit film que la loi du format admet, un disque dans le cadre de
 * 240 à 30 images par seconde pendant trois secondes. Chaque témoin le déforme par `over` pour obtenir son refus.
 */
type Json = Readonly<Record<string, unknown>>;

const fixed = (k: number | readonly number[]): Json => ({ a: 0, k });

const DISC: Json = {
  ty: 'gr',
  it: [
    { ty: 'el', p: fixed([120, 120]), s: fixed([80, 80]) },
    { ty: 'fl', c: fixed([1, 0.4, 0.2, 1]), o: fixed(100), r: 1 },
    { ty: 'tr', a: fixed([0, 0]), p: fixed([0, 0]), s: fixed([100, 100]), r: fixed(0), o: fixed(100), sk: fixed(0), sa: fixed(0) },
  ],
};

export const sampleStickerFilm = (over: Json = {}): Json => ({
  v: '5.12.0',
  fr: 30,
  ip: 0,
  op: 90,
  w: 240,
  h: 240,
  nm: 'essai',
  ddd: 0,
  assets: [],
  layers: [
    {
      ddd: 0,
      ind: 1,
      ty: 4,
      nm: 'art',
      sr: 1,
      ip: 0,
      op: 90,
      st: 0,
      bm: 0,
      ks: { o: fixed(100), r: fixed(0), p: fixed([0, 0, 0]), a: fixed([0, 0, 0]), s: fixed([100, 100, 100]) },
      shapes: [DISC],
    },
  ],
  ...over,
});

export const stickerFilmFile = (value: unknown, name = 'coucou.json'): File => new File([JSON.stringify(value)], name, { type: 'application/json' });
