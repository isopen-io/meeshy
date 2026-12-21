/**
 * #25192, #25209 — la recherche dans une conversation trouve un message par le
 * NOM d'une de ses pièces jointes, jamais sur un message chiffré de bout en bout.
 *
 * La clause est évaluée par le double qui LIT un `where` MongoDB (champ absent ≠
 * champ nul) : un témoin qui comparerait la clause à sa propre copie ne pourrait
 * pas tomber.
 *
 * @jest-environment node
 */

import { describe, it, expect } from '@jest/globals';
import { matchesMongoWhere } from '../../../__tests__/helpers/mongo-where';
import { searchTermMatch, withSearchTerm } from '../searchTermMatch';

type Row = Record<string, unknown>;

const message = (over: Row = {}): Row => ({
  id: 'm1',
  content: 'voici le document',
  attachments: [{ originalName: 'recette.pdf' }],
  ...over,
});

const finds = (row: Row, term: string): boolean => matchesMongoWhere(row, searchTermMatch(term) as Row);

describe('searchTermMatch (#25192)', () => {
  it('trouve un message par le nom de sa pièce jointe, sans tenir compte de la casse', () => {
    expect(finds(message(), 'pdf')).toBe(true);
    expect(finds(message(), 'RECETTE')).toBe(true);
  });

  it('trouve toujours un message par son texte', () => {
    expect(finds(message({ attachments: [] }), 'document')).toBe(true);
  });

  it('ne trouve pas un message dont ni le texte ni les pièces ne portent le terme', () => {
    expect(finds(message(), 'facture')).toBe(false);
  });

  it('trouve le nom d’une pièce sur un message antérieur au champ de chiffrement', () => {
    expect(finds(message(), 'pdf')).toBe(true);
    expect(finds(message({ encryptionMode: null }), 'pdf')).toBe(true);
  });

  it('trouve le nom d’une pièce sur un message que le serveur lit (server, hybrid)', () => {
    expect(finds(message({ encryptionMode: 'server' }), 'pdf')).toBe(true);
    expect(finds(message({ encryptionMode: 'hybrid' }), 'pdf')).toBe(true);
  });

  it('ne cherche jamais le nom d’une pièce d’un message chiffré de bout en bout', () => {
    expect(finds(message({ encryptionMode: 'e2ee' }), 'pdf')).toBe(false);
  });
});

describe('withSearchTerm (#25192)', () => {
  it('garde la fenêtre keyset que la collection a déjà posée en AND', () => {
    const fenetre = { createdAt: { lt: new Date('2026-12-20T10:00:00Z') } };
    const where = withSearchTerm({ conversationId: 'c1', AND: [fenetre] }, 'pdf');
    expect(where.AND).toHaveLength(2);
    expect(where.AND[0]).toBe(fenetre);
  });

  it('accepte une base sans AND et garde ses autres clés', () => {
    const where = withSearchTerm({ conversationId: 'c1', deletedAt: null }, 'pdf');
    expect(where.conversationId).toBe('c1');
    expect(where.AND).toHaveLength(1);
    expect(matchesMongoWhere({ ...message(), conversationId: 'c1', deletedAt: null }, where as Row)).toBe(true);
  });
});
