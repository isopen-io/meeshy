import { GlobalRegistrator } from '@happy-dom/global-registrator';
import { Window } from 'happy-dom';

const paires: Array<[string, string]> = [
  ['Document', 'hidden'], ['Element', 'clientHeight'], ['Element', 'scrollHeight'],
  ['HTMLElement', 'animate'], ['Element', 'animate'], ['HTMLElement', 'offsetHeight'],
  ['Element', 'addEventListener'], ['HTMLMediaElement', 'paused'], ['HTMLDivElement', 'scrollTop'],
  ['HTMLCanvasElement', 'captureStream'], ['HTMLAnchorElement', 'click'], ['HTMLElement', 'click'],
];

const own = (ctor: unknown, prop: string) =>
  typeof ctor === 'function' && (ctor as { prototype?: object }).prototype
    ? Object.getOwnPropertyDescriptor((ctor as { prototype: object }).prototype, prop) !== undefined
    : null;

const fenetre = new Window() as unknown as Record<string, unknown>;
const parFenetre = paires.map(([c, p]) => own(fenetre[c], p));

GlobalRegistrator.register();
const g = globalThis as unknown as Record<string, unknown>;
const parGlobal = paires.map(([c, p]) => own(g[c], p));

let ecarts = 0;
for (let i = 0; i < paires.length; i += 1) {
  const [c, p] = paires[i]!;
  const a = parFenetre[i];
  const b = parGlobal[i];
  const marque = a === b ? '   ' : '≠≠≠';
  if (a !== b) ecarts += 1;
  console.log(`${marque} ${c}.prototype.${p}  new Window()=${a}  registré=${b}`);
}
console.log(`\n${ecarts} écart(s) sur ${paires.length}`);
