import { describe, it, expect, jest } from '@jest/globals';
import { ReachabilityBusyError } from '../../phoneReachability/phoneReachabilityStore';
import { safely, servedUnlessBusy } from '../relayKit';

describe('servedUnlessBusy', () => {
  it('rend les états dans l’ordre des émetteurs, sans ceux qui n’ont rien ni ceux dont le verrou reste pris', async () => {
    const read = async (id: string): Promise<string | null> => {
      if (id === 'pris') throw new ReachabilityBusyError();
      return id === 'rien' ? null : `état de ${id}`;
    };
    expect(await servedUnlessBusy(['a', 'pris', 'rien', 'b'], read)).toEqual(['état de a', 'état de b']);
  });

  it('toute autre erreur remonte : une base en panne n’est pas une liste vide', async () => {
    await expect(servedUnlessBusy(['a'], async () => { throw new Error('base'); })).rejects.toThrow('base');
  });
});

describe('safely', () => {
  it('envoie une fois, et un canal en panne ne lève pas', () => {
    const send = jest.fn(() => { throw new Error('canal'); });
    expect(() => safely(send)).not.toThrow();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
