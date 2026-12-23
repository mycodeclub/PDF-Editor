import { operators, removeOperators, type Removal } from './content-stream';

const bytes = (s: string) => new TextEncoder().encode(s);
const text = (b: Uint8Array) => new TextDecoder().decode(b);
const removal = (r: Partial<Removal>): Removal => ({ text: new Map(), images: new Set(), textCount: 0, ...r });
const never = () => false;

describe('content stream', () => {
  it('reads operators around strings, dictionaries and comments', () => {
    const src = '/P <</MCID 0>> BDC % (note) Tj\n(a \\) b (nested)) Tj <0041> Tj EMC';
    expect([...operators(bytes(src))].map((o) => o.name)).toEqual(['BDC', 'Tj', 'Tj', 'EMC']);
  });

  it('removes only the chosen text and leaves every other byte alone', () => {
    const src = 'BT /F1 12 Tf 10 20 Td (one) Tj 0 -14 Td (two) Tj ET 0 0 5 5 re f';
    const out = text(removeOperators(bytes(src), removal({ text: new Map([[1, 0]]), textCount: 2 }), never));
    expect(out).toBe('BT /F1 12 Tf 10 20 Td (one) Tj 0 -14 Td [0.000] TJ ET 0 0 5 5 re f');
  });

  it('keeps the space the removed text took up when more text follows directly', () => {
    const out = text(
      removeOperators(bytes('BT (one) Tj [-50 (two)] TJ ET'), removal({ text: new Map([[0, -1500]]), textCount: 2 }), never),
    );
    expect(out).toContain('[-1450.000] TJ [-50 (two)] TJ');
  });

  it('keeps the line move that belongs to the quote operator', () => {
    const out = text(removeOperators(bytes("(a) ' (b) '"), removal({ text: new Map([[0, 0]]), textCount: 2 }), never));
    expect(out).toBe("T* [0.000] TJ (b) '");
  });

  it('removes a picture but not other drawings', () => {
    const out = text(removeOperators(bytes('/Form Do /Im1 Do /Im2 Do'), removal({ images: new Set([1]) }), (n) => n.startsWith('Im')));
    expect(out).toBe('/Form Do /Im1 Do ');
  });

  it('does not mistake inline picture data for operators', () => {
    const src = 'BI /W 1 /H 1 ID (Tj \u0001 EI (x) Tj';
    expect([...operators(bytes(src))].map((o) => o.name)).toEqual(['BI', 'Tj']);
  });

  it('refuses to guess when the page does not match', () => {
    expect(() => removeOperators(bytes('(a) Tj'), removal({ textCount: 2 }), never)).toThrowError();
  });
});
