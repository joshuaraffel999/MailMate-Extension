import { describe, expect, it } from 'vitest';
import { cleanName, fillHtml, fillText, firstName, guessName, hasNameToken, recipientName } from '../src/campaign/personalize';
import { classifyEntries, parsePasted } from '../src/campaign/recipients';
import { analyzeCsv, rowName } from '../src/csv/import-parser';

describe('cleanName', () => {
  it('tidies spaces, quotes and all-caps or all-lowercase names', () => {
    expect(cleanName('  "anna   lee" ')).toBe('Anna Lee');
    expect(cleanName('ANNE-MARIE O’BRIEN')).toBe('Anne-Marie O’Brien');
    expect(cleanName("o'neil")).toBe("O'Neil");
    expect(cleanName('McDonald')).toBe('McDonald');
    expect(cleanName('José ÁLVAREZ')).toBe('José ÁLVAREZ');
  });
  it('rejects empty values, addresses and values without letters', () => {
    expect(cleanName('')).toBeUndefined();
    expect(cleanName('   ')).toBeUndefined();
    expect(cleanName('a@x.com')).toBeUndefined();
    expect(cleanName('1234')).toBeUndefined();
  });
});

describe('firstName and recipientName', () => {
  it('finds the first name', () => {
    expect(firstName('Anna Lee')).toBe('Anna');
    expect(firstName('Lee, Anna')).toBe('Anna');
    expect(firstName('Dr. Anna Lee')).toBe('Anna');
    expect(firstName('Anna')).toBe('Anna');
  });
  it('ignores guessed names until accepted', () => {
    expect(recipientName({ name: 'Anna Lee' }, 'first')).toBe('Anna');
    expect(recipientName({ name: 'Anna Lee' }, 'full')).toBe('Anna Lee');
    expect(recipientName({ name: 'Anna', nameGuessed: true }, 'first')).toBeUndefined();
    expect(recipientName({}, 'first')).toBeUndefined();
  });
});

describe('guessName', () => {
  it('guesses from personal addresses', () => {
    expect(guessName('anna.lee@acme.com')).toBe('Anna Lee');
    expect(guessName('anna@acme.com')).toBe('Anna');
    expect(guessName('anna_lee+news@acme.com')).toBe('Anna Lee');
    expect(guessName('bob.smith2@acme.com')).toBe('Bob Smith');
  });
  it('skips role addresses, initials and numbers', () => {
    expect(guessName('info@acme.com')).toBeUndefined();
    expect(guessName('sales.team@acme.com')).toBeUndefined();
    expect(guessName('no-reply@acme.com')).toBeUndefined();
    expect(guessName('j.smith@acme.com')).toBeUndefined();
    expect(guessName('12345@acme.com')).toBeUndefined();
    expect(guessName('support2@acme.com')).toBeUndefined();
  });
});

describe('filling {Name}', () => {
  it('detects the placeholder in any case', () => {
    expect(hasNameToken('Hi {Name},')).toBe(true);
    expect(hasNameToken('Hi { name },')).toBe(true);
    expect(hasNameToken('Hi there')).toBe(false);
  });
  it('fills the subject', () => {
    expect(fillText('Quick question for {Name}', 'Anna', 'there')).toBe('Quick question for Anna');
    expect(fillText('Hi {Name}', undefined, 'there')).toBe('Hi there');
    expect(fillText('Hi {Name}, a question', undefined, '')).toBe('Hi, a question');
    expect(fillText('{Name}, a question', undefined, '')).toBe('a question');
  });
  it('fills the body and escapes the name', () => {
    expect(fillHtml('<div>Hi {Name},</div><div>Bye {name}</div>', 'Anna', 'there')).toBe('<div>Hi Anna,</div><div>Bye Anna</div>');
    expect(fillHtml('<div>Hi {Name},</div>', '<b>Tom & Co</b>', 'there')).toBe('<div>Hi &lt;b&gt;Tom &amp; Co&lt;/b&gt;,</div>');
    expect(fillHtml('<div>Hi&nbsp;{Name},</div>', undefined, '')).toBe('<div>Hi,</div>');
    expect(fillHtml('<div>Hi {Name},</div>', undefined, ' there ')).toBe('<div>Hi there,</div>');
  });
});

describe('pasting names', () => {
  it('reads Name <address>, several per line', () => {
    expect(parsePasted('Anna Lee <anna@acme.com>, "Bob" <bob@acme.com>')).toEqual([
      { raw: 'anna@acme.com', name: 'Anna Lee' },
      { raw: 'bob@acme.com', name: 'Bob' },
    ]);
  });
  it('reads one address with a name next to it', () => {
    expect(parsePasted('anna@acme.com, Anna\nBob Smith\tbob@acme.com\ncarol@acme.com Carol Jones')).toEqual([
      { raw: 'anna@acme.com', name: 'Anna' },
      { raw: 'bob@acme.com', name: 'Bob Smith' },
      { raw: 'carol@acme.com', name: 'Carol Jones' },
    ]);
  });
  it('keeps the first field as the name when a line has more fields', () => {
    expect(parsePasted('anna@acme.com, Anna Lee, Acme Inc')).toEqual([{ raw: 'anna@acme.com', name: 'Anna Lee' }]);
  });
  it('keeps lines of bare addresses as before', () => {
    expect(parsePasted('a@x.com, b@x.com c@x.com\nbad')).toEqual([{ raw: 'a@x.com' }, { raw: 'b@x.com' }, { raw: 'c@x.com' }, { raw: 'bad' }]);
  });
  it('handles bare addresses mixed with named ones', () => {
    expect(parsePasted('c@x.com, Anna <a@x.com> d@x.com')).toEqual([{ raw: 'c@x.com' }, { raw: 'a@x.com', name: 'Anna' }, { raw: 'd@x.com' }]);
  });
  it('classifies entries and keeps names of duplicates', () => {
    const r = classifyEntries(parsePasted('Anna <A@x.com>\nb@x.com, Bob\nbad'), ['b@x.com']);
    expect(r.valid).toEqual([{ email: 'a@x.com', name: 'Anna' }]);
    expect(r.duplicates).toEqual(['b@x.com']);
    expect(r.names.get('b@x.com')).toBe('Bob');
    expect(r.invalid).toEqual(['bad']);
  });
});

describe('CSV name columns', () => {
  it('finds first and last name columns', () => {
    const t = analyzeCsv('Email,First Name,Last Name\nann@x.com,Ann,Lee');
    expect([t.nameColumn, t.lastNameColumn]).toEqual([1, 2]);
    expect(rowName(t.rows[0], t.nameColumn, t.lastNameColumn)).toBe('Ann Lee');
  });
  it('finds a full name column', () => {
    const t = analyzeCsv('name,email\nAnn Lee,ann@x.com');
    expect([t.nameColumn, t.lastNameColumn]).toEqual([0, -1]);
    expect(rowName(t.rows[0], t.nameColumn, -1)).toBe('Ann Lee');
  });
  it('has no name column without headers', () => {
    const t = analyzeCsv('ann@x.com,Ann');
    expect(t.nameColumn).toBe(-1);
    expect(rowName(t.rows[0], -1, -1)).toBe('');
  });
});
