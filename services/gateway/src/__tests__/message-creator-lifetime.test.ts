/**
 * #26334 — tout créateur de `Message` grave l'échéance de durée de vie. Le
 * balayage des créateurs (`message-creator-sweep`) garantit que chacun étale
 * `LIVE_MESSAGE_MARK` ; celui-ci, que l'échéance voyage à côté, sur la même ligne.
 */
import { execFileSync } from 'child_process';
import { readFileSync } from 'fs';
import { join } from 'path';

const SRC = join(__dirname, '..');

/** La bulle d'un appel qui VIT n'a pas d'échéance : elle se grave avec son résumé (`call-bubble-on-mongo.test.ts`). */
const WHILE_THE_CALL_LIVES = /^services\/CallService\.ts:\s*\.\.\.LIVE_MESSAGE_MARK \/\/ #26334 — l'appel vit/;

const spreads = execFileSync('grep', ['-rln', '--include=*.ts', '--exclude-dir=__tests__', '[.][.][.]LIVE_MESSAGE_MARK', SRC], { encoding: 'utf8' })
  .trim()
  .split('\n')
  .flatMap((file) =>
    readFileSync(file, 'utf8').split('\n').filter((line) => line.includes('...LIVE_MESSAGE_MARK')).map((line) => ({ file: file.slice(SRC.length + 1), line })));

const isLiveCall = ({ file, line }: (typeof spreads)[number]) => WHILE_THE_CALL_LIVES.test(`${file}:${line}`);

describe('créateurs de Message', () => {
  it('le balayage voit les créateurs du dépôt', () => {
    expect(spreads.length).toBeGreaterThanOrEqual(6);
  });

  it('un seul naît sans échéance : la bulle d’un appel qui vit', () => {
    expect(spreads.filter(isLiveCall)).toHaveLength(1);
  });

  it.each(spreads.filter((spread) => !isLiveCall(spread)))('$file grave l’échéance de durée de vie', ({ line }) => {
    expect(line).toMatch(/\.\.\.\(await lifetimeAtSend\(/);
  });
});
