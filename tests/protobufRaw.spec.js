import { getData, isProtobufWire } from '@/protobufRaw';

// ---- wire-format encoding helpers (mirror of the decoder contract) ---------

function encVarint(value) {
  let x = BigInt(value);
  const bytes = [];
  do {
    let b = Number(x & 0x7fn);
    x >>= 7n;
    if (x > 0n) b |= 0x80;
    bytes.push(b);
  } while (x > 0n);
  return Buffer.from(bytes);
}

const tag = (field, wire) => encVarint((BigInt(field) << 3n) | BigInt(wire));

const msgVarint = (field, value) => Buffer.concat([tag(field, 0), encVarint(value)]);

function msgString(field, str) {
  const body = Buffer.from(str, 'utf8');
  return Buffer.concat([tag(field, 2), encVarint(body.length), body]);
}

function msgBytes(field, bytes) {
  return Buffer.concat([tag(field, 2), encVarint(bytes.length), bytes]);
}

function msgFixed32(field, value) {
  const body = Buffer.alloc(4);
  body.writeFloatLE(value, 0);
  return Buffer.concat([tag(field, 5), body]);
}

function msgFixed64(field, low, high) {
  const body = Buffer.alloc(8);
  body.writeUInt32LE(low >>> 0, 0);
  body.writeUInt32LE(high >>> 0, 4);
  return Buffer.concat([tag(field, 1), body]);
}

// ---- getData ---------------------------------------------------------------

describe('protobufRaw.getData', () => {
  it('returns [] for an empty buffer', () => {
    expect(getData(Buffer.alloc(0))).toEqual([]);
  });

  it('decodes a single small varint field as a number', () => {
    expect(getData(msgVarint(1, 150))).toEqual([{ 1: 150 }]);
  });

  it('decodes a varint of 0', () => {
    expect(getData(msgVarint(1, 0))).toEqual([{ 1: 0 }]);
  });

  it('decodes a string (length-delimited) field', () => {
    expect(getData(msgString(2, 'hi'))).toEqual([{ 2: 'hi' }]);
  });

  it('keeps tab/newline/carriage-return text as a string', () => {
    expect(getData(msgString(2, 'line1\nline2\tend\r'))).toEqual([
      { 2: 'line1\nline2\tend\r' },
    ]);
  });

  it('decodes a multi-byte tag for a large field number', () => {
    expect(getData(msgString(300, 'x'))).toEqual([{ 300: 'x' }]);
  });

  it('keeps repeated fields as separate entries in order', () => {
    const buf = Buffer.concat([msgVarint(1, 1), msgVarint(1, 2)]);
    expect(getData(buf)).toEqual([{ 1: 1 }, { 1: 2 }]);
  });

  it('decodes an empty length-delimited field as empty string', () => {
    expect(getData(msgBytes(3, Buffer.alloc(0)))).toEqual([{ 3: '' }]);
  });

  it('decodes fixed32 (float) fields', () => {
    const [field] = getData(msgFixed32(4, 3.14));
    expect(field[4]).toBeCloseTo(3.14, 5);
  });

  it('decodes fixed64 fields as {low, high, unsigned}', () => {
    expect(getData(msgFixed64(5, 1, 2))).toEqual([
      { 5: { low: 1, high: 2, unsigned: true } },
    ]);
  });

  it('decodes several fields while preserving order', () => {
    const buf = Buffer.concat([msgString(1, 'John'), msgVarint(2, 150)]);
    expect(getData(buf)).toEqual([{ 1: 'John' }, { 2: 150 }]);
  });

  it('decodes a nested message', () => {
    const inner = msgVarint(1, 5);
    const outer = msgBytes(2, inner);
    expect(getData(outer)).toEqual([{ 2: [{ 1: 5 }] }]);
  });

  it('falls back to a raw Buffer when length-delimited bytes are neither text nor a message', () => {
    // 0x0b is a control byte (not printable) and decodes as field 1 / wire 3,
    // which decodeMessage rejects, so the raw sub-buffer is returned.
    const raw = Buffer.from([0x0b]);
    const [field] = getData(msgBytes(1, raw));
    expect(Buffer.isBuffer(field[1])).toBe(true);
    expect(field[1].equals(raw)).toBe(true);
  });

  it('falls back to a raw Buffer for invalid UTF-8 bytes', () => {
    const raw = Buffer.from([0xff, 0xfe]);
    const [field] = getData(msgBytes(1, raw));
    expect(Buffer.isBuffer(field[1])).toBe(true);
    expect(field[1].equals(raw)).toBe(true);
  });

  describe('64-bit varint precision', () => {
    it('keeps values within the safe integer range as numbers', () => {
      expect(getData(msgVarint(1, Number.MAX_SAFE_INTEGER))).toEqual([
        { 1: Number.MAX_SAFE_INTEGER },
      ]);
    });

    it('renders values above Number.MAX_SAFE_INTEGER as decimal strings', () => {
      expect(getData(msgVarint(1, '9007199254740993'))).toEqual([
        { 1: '9007199254740993' },
      ]);
    });

    it('renders a max uint64 as a decimal string', () => {
      expect(getData(msgVarint(1, '18446744073709551615'))).toEqual([
        { 1: '18446744073709551615' },
      ]);
    });
  });

  describe('malformed input', () => {
    it('rejects field number 0', () => {
      expect(() => getData(Buffer.from([0x00]))).toThrow('invalid field number');
    });

    it('rejects unsupported wire types (groups)', () => {
      expect(() => getData(tag(1, 3))).toThrow('unsupported wire type 3');
    });

    it('rejects all unsupported wire types', () => {
      [3, 4, 6, 7].forEach((wire) => {
        expect(() => getData(tag(1, wire))).toThrow(`unsupported wire type ${wire}`);
      });
    });

    it('throws on a length-delimited length that overruns the buffer', () => {
      expect(() => getData(Buffer.concat([tag(1, 2), encVarint(10)])))
        .toThrow('length out of range');
    });

    it('throws on a truncated varint', () => {
      expect(() => getData(Buffer.from([0x08, 0x80]))).toThrow('unexpected end of buffer');
    });

    it('throws on a truncated length varint', () => {
      expect(() => getData(Buffer.from([0x0a, 0x80]))).toThrow('unexpected end of buffer');
    });

    it('throws on a varint that is too long', () => {
      const longValue = Buffer.concat([tag(1, 0), Buffer.alloc(11, 0x80)]);
      expect(() => getData(longValue)).toThrow('varint too long');
      const longTag = Buffer.alloc(6, 0x80);
      expect(() => getData(longTag)).toThrow('varint too long');
    });

    it('throws on truncated fixed32/fixed64 values', () => {
      expect(() => getData(Buffer.concat([tag(1, 5), Buffer.alloc(3)])))
        .toThrow('unexpected end of buffer');
      expect(() => getData(Buffer.concat([tag(1, 1), Buffer.alloc(7)])))
        .toThrow('unexpected end of buffer');
    });
  });
});

// ---- isProtobufWire --------------------------------------------------------

describe('protobufRaw.isProtobufWire', () => {
  it('treats an empty buffer as valid (callers guard on emptiness)', () => {
    expect(isProtobufWire(Buffer.alloc(0))).toBe(true);
  });

  it('accepts a classic "Person" message', () => {
    // field1: "John", field2: 150
    const buf = Buffer.concat([
      Buffer.from([0x0a, 0x04, 0x4a, 0x6f, 0x68, 0x6e]),
      Buffer.from([0x10, 0x96, 0x01]),
    ]);
    expect(isProtobufWire(buf)).toBe(true);
    expect(getData(buf)).toEqual([{ 1: 'John' }, { 2: 150 }]);
  });

  it('accepts nested messages, fixed32 and fixed64', () => {
    const inner = msgVarint(1, 5);
    const buf = Buffer.concat([
      msgBytes(2, inner),
      msgFixed32(3, 1.5),
      msgFixed64(4, 7, 8),
    ]);
    expect(isProtobufWire(buf)).toBe(true);
  });

  it('rejects plain text', () => {
    expect(isProtobufWire(Buffer.from('hello world'))).toBe(false);
  });

  it('rejects field number 0', () => {
    expect(isProtobufWire(Buffer.from([0x00]))).toBe(false);
  });

  it('rejects unsupported wire types', () => {
    expect(isProtobufWire(tag(1, 3))).toBe(false);
    expect(isProtobufWire(tag(1, 4))).toBe(false);
    expect(isProtobufWire(tag(1, 6))).toBe(false);
    expect(isProtobufWire(tag(1, 7))).toBe(false);
  });

  it('rejects a truncated tag varint', () => {
    expect(isProtobufWire(Buffer.from([0x80]))).toBe(false);
  });

  it('rejects a length-delimited length that overruns the buffer', () => {
    expect(isProtobufWire(Buffer.concat([tag(1, 2), encVarint(10)]))).toBe(false);
  });

  it('rejects a length varint with bit 31 set without looping', () => {
    // Three valid varint fields, then a wire-type-2 field whose length varint
    // is 0xFFFFFFF4. Signed 32-bit bit ops used to make the length negative,
    // moving the cursor backwards and hanging the loop forever.
    const attack = Buffer.from('0801080108010af4ffffff0f', 'hex');
    expect(isProtobufWire(attack)).toBe(false);
  });

  it('rejects truncated fixed32, fixed64 and length varints', () => {
    expect(isProtobufWire(Buffer.concat([tag(1, 5), Buffer.alloc(3)]))).toBe(false);
    expect(isProtobufWire(Buffer.concat([tag(1, 1), Buffer.alloc(7)]))).toBe(false);
    expect(isProtobufWire(Buffer.from([0x0a, 0x80]))).toBe(false);
  });

  it('rejects overlong varints and tags', () => {
    expect(isProtobufWire(Buffer.concat([tag(1, 0), Buffer.alloc(11, 0x80)]))).toBe(false);
    expect(isProtobufWire(Buffer.alloc(6, 0x80))).toBe(false);
  });

  it('accepts a multi-byte tag', () => {
    expect(isProtobufWire(msgString(300, 'x'))).toBe(true);
  });

  it('accepts tags with bit 31 set (large field numbers)', () => {
    [268435456, 536870911].forEach((field) => {
      const buf = msgVarint(field, 1);
      expect(isProtobufWire(buf)).toBe(true);
      expect(getData(buf)).toEqual([{ [field]: 1 }]);
    });
  });
});

// ---- cross-check: anything the validator accepts must decode ----------------

describe('isProtobufWire / getData consistency', () => {
  const samples = {
    empty: Buffer.alloc(0),
    varint: msgVarint(1, 150),
    bigVarint: msgVarint(1, '18446744073709551615'),
    string: msgString(2, 'hello'),
    stringWithWhitespace: msgString(2, 'a\tb\nc\r'),
    largeField: msgString(300, 'x'),
    rawBytes: msgBytes(2, Buffer.from([0xff, 0xfe])),
    nested: msgBytes(2, msgVarint(1, 5)),
    fixed32: msgFixed32(4, 3.14),
    fixed64: msgFixed64(5, 1, 2),
    mixed: Buffer.concat([
      msgString(1, 'John'),
      msgVarint(2, 150),
      msgBytes(3, msgVarint(1, 1)),
    ]),
  };

  Object.entries(samples).forEach(([name, buf]) => {
    it(`accepts and decodes "${name}" without throwing`, () => {
      expect(isProtobufWire(buf)).toBe(true);
      expect(() => getData(buf)).not.toThrow();
    });
  });
});
