import { describe, it, expect } from 'vitest';
import { validMerge, activeRecords, mfValue, mfLabel, parseCsv, listFromGrid, guessMap, compare, recordObj, makeOpt } from '../../src/editor/mail.js';
import { splitDoc, joinDoc, DEFAULT_SETUP } from '../../src/editor/richText.js';

const list = () => validMerge({
  type: 'letters', fields: ['First Name', 'Last Name', 'Company', 'Street', 'City', 'State', 'ZIP', 'Amount'],
  rows: [['Ada', 'Lovelace', 'Analytical', '12 Engine St', 'London', 'LN', '10001', '250'], ['Alan', 'Turing', '', '1 Park', 'Bletchley', 'MK', '2', '0'], ['Grace', 'Hopper', 'Navy', '3 Cobol', 'Arlington', 'VA', '22201', '90']],
});

describe('Mailings', () => {
  it('reads CSV with quotes, commas inside quotes and a byte-order mark', () => {
    const g = parseCsv('﻿Name,Address\n"Lovelace, Ada","12 ""Engine"" St"\r\nTuring,1 Park\n');
    expect(g).toEqual([['Name', 'Address'], ['Lovelace, Ada', '12 "Engine" St'], ['Turing', '1 Park']]);
    expect(parseCsv('a;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(listFromGrid([['Name', '', 'Name'], ['x', 'y', 'z']]).fields).toEqual(['Name', 'Column 2', 'Name 2']);
  });
  it('guesses address fields from column names', () => {
    expect(guessMap(['First Name', 'Surname', 'ZIP', 'Street', 'E-mail'])).toMatchObject({ 'First Name': 'First Name', 'Last Name': 'Surname', 'Postal Code': 'ZIP', 'Address 1': 'Street', 'E-mail Address': 'E-mail' });
  });
  it('builds the address block and greeting line', () => {
    const m = list();
    expect(mfValue('@address', makeOpt({ name: 'full', company: '1', country: 'auto' }), recordObj(m, 0), m)).toBe('Ada Lovelace\nAnalytical\n12 Engine St\nLondon, LN 10001');
    expect(mfValue('@greeting', makeOpt({ salutation: 'Dear', name: 'first', punct: ',' }), recordObj(m, 2), m)).toBe('Dear Grace,');
    expect(mfValue('@greeting', '', { }, m)).toBe('Dear Sir or Madam,');
    expect(mfValue('Amount', '', recordObj(m, 0), m)).toBe('250');
  });
  it('applies If…Then…Else, Skip Record If and the unticked records', () => {
    const m = list();
    const opt = makeOpt({ field: 'Amount', op: '>', value: '100', then: 'Pay', else: 'Thanks' });
    expect([0, 2].map((i) => mfValue('@if', opt, recordObj(m, i), m))).toEqual(['Pay', 'Thanks']);
    expect(compare('9', '<', '10')).toBe(true); // numbers compare as numbers
    expect(activeRecords({ ...m, off: [1] })).toEqual([0, 2]);
    expect(activeRecords({ ...m, skip: { field: 'Company', op: 'empty', value: '' } })).toEqual([0, 2]);
  });
  it('shows «labels» for fields', () => {
    expect(mfLabel('Amount')).toBe('«Amount»');
    expect(mfLabel('@address')).toBe('«AddressBlock»');
    expect(mfLabel('@next')).toBe('«Next Record»');
  });
  it('keeps the recipient list with the document and drops bad data', () => {
    const back = splitDoc(joinDoc({ ...DEFAULT_SETUP, merge: list() }, '<p>x</p>')).setup.merge;
    expect(back.rows).toHaveLength(3);
    expect(back.type).toBe('letters');
    expect(validMerge({ type: 'fax', fields: ['A', 'A', ''], rows: [['1', '2'], 'x'], off: [5, 0], skip: { field: 'Nope', op: '=' } }))
      .toEqual({ type: 'normal', source: '', fields: ['A'], rows: [['1']], off: [0], map: {}, skip: null });
    expect(joinDoc(DEFAULT_SETUP, '')).not.toContain('data-merge');
  });
});
