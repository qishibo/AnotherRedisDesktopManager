import zlib from 'zlib';
import util from '@/util';

describe('util buffer helpers', () => {
  it('bufVisible detects printable buffers', () => {
    expect(util.bufVisible('hello')).toBe(true);
    expect(util.bufVisible(Buffer.from('hello'))).toBe(true);
    expect(util.bufVisible(Buffer.from('中文'))).toBe(true);
    expect(util.bufVisible(Buffer.from('C:\\Users'))).toBe(true);
    expect(util.bufVisible(Buffer.from('a\nb'))).toBe(true);
    expect(util.bufVisible(Buffer.alloc(0))).toBe(true);
    expect(util.bufVisible(Buffer.from([0x80, 0xff]))).toBe(false);
    expect(util.bufVisible(Buffer.from([0xe4, 0xb8]))).toBe(false);
  });

  it('bufToString stringifies visible buffers and treats others as hex', () => {
    expect(util.bufToString('hello')).toBe('hello');
    const notBuffer = { a: 1 };
    expect(util.bufToString(notBuffer)).toBe(notBuffer);
    expect(util.bufToString(Buffer.from('hello'))).toBe('hello');
    expect(util.bufToString(Buffer.from('a\nb'))).toBe('a\nb');
    expect(util.bufToString(Buffer.from([0x80]))).toBe('\\x80');
    expect(util.bufToString(Buffer.from([0x5c, 0x78, 0xff]))).toBe('\\\\x\\xff');
    expect(util.bufToString(Buffer.from([0x00, 0x41, 0xff]), true)).toBe('\\x00A\\xff');
    expect(util.bufToString(Buffer.alloc(0))).toBe('');
  });

  it('bufToString escapes every backslash when escapeBackslash is true', () => {
    const visibleSlashX = Buffer.from('\\xe1');
    expect(util.bufToString(visibleSlashX, false)).toBe('\\xe1');
    expect(util.bufToString(visibleSlashX, true)).toBe('\\\\xe1');

    const pathText = Buffer.from('C:\\Users\\new');
    expect(util.bufToString(pathText, true)).toBe('C:\\\\Users\\\\new');

    const jsonText = Buffer.from('{"a":"b\\nc"}');
    expect(util.bufToString(jsonText, true)).toBe('{"a":"b\\\\nc"}');

    const newlineText = Buffer.from('a\nb');
    expect(util.bufToString(newlineText, false)).toBe('a\nb');
    expect(util.bufToString(newlineText, true)).toBe('a\nb');

    expect(util.bufToString(Buffer.from('中文\\xOK'), true)).toBe('中文\\\\xOK');
    expect(util.bufToString(Buffer.from('中文OK'), true)).toBe('中文OK');
    expect(util.bufToString(Buffer.from('\\\\x\\x\\'), true)).toBe('\\\\\\\\x\\\\x\\\\');
    expect(util.bufToString(Buffer.alloc(0), true)).toBe('');

    const mixedVisibleText = '中文ABCabc123!@#$%^&*()-_=+[]{};"\',./<>?|~`\\x41\\e1';
    const mixedVisible = Buffer.from(mixedVisibleText);
    expect(util.bufVisible(mixedVisible)).toBe(true);
    expect(util.bufToString(mixedVisible)).toBe(mixedVisibleText);
    expect(util.bufToString(mixedVisible, true)).toBe(
      '中文ABCabc123!@#$%^&*()-_=+[]{};"\',./<>?|~`\\\\x41\\\\e1',
    );
    expect(util.xToBuffer(util.bufToString(mixedVisible, true)).equals(mixedVisible)).toBe(true);
  });

  it('bufToString ignores escapeBackslash for non-visible buffers', () => {
    const binary = Buffer.from([0x5c, 0x78, 0xff]);
    expect(util.bufVisible(binary)).toBe(false);
    expect(util.bufToString(binary)).toBe('\\\\x\\xff');
    expect(util.bufToString(binary, false)).toBe('\\\\x\\xff');
    expect(util.bufToString(binary, true)).toBe('\\\\x\\xff');
  });

  it('bufToString hex branch keeps printable ASCII, escapes backslash and non-printable bytes', () => {
    expect(util.bufToString(Buffer.from([0x80, 0x20, 0x7e]))).toBe('\\x80 ~');
    expect(util.bufToString(Buffer.from([0x00, 0x0a, 0x1f, 0x7f, 0xff])))
      .toBe('\\x00\\x0a\\x1f\\x7f\\xff');
    expect(util.bufToString(Buffer.from([0x5c, 0xff]))).toBe('\\\\\\xff');
    expect(util.bufToString(Buffer.from([0x5c, 0x78, 0xff]))).toBe('\\\\x\\xff');
    expect(util.bufToString(Buffer.from([0xff, 0x5c]))).toBe('\\xff\\\\');
    expect(util.bufToString(Buffer.from([0x5c, 0x41, 0xff]))).toBe('\\\\A\\xff');

    const printable = [];
    for (let code = 0x20; code <= 0x7e; code += 1) {
      printable.push(code);
    }
    const expected = `\\xff${printable
      .map(code => (code === 0x5c ? '\\\\' : String.fromCharCode(code)))
      .join('')}`;
    expect(util.bufToString(Buffer.from([0xff, ...printable]))).toBe(expected);
    expect(util.bufToString(Buffer.from('Hello, world!'))).toBe('Hello, world!');
  });

  it('bufToQuotation wraps text in quotes and escapes double quotes', () => {
    expect(util.bufToQuotation(Buffer.from('hello'))).toBe('"hello"');
    expect(util.bufToQuotation(Buffer.from('a"b'))).toBe('"a\\"b"');
    expect(util.bufToQuotation(Buffer.from('a\\b'))).toBe('"a\\\\b"');
    expect(util.bufToQuotation(Buffer.from([0x5c, 0x78, 0xff]))).toBe('"\\\\x\\xff"');
  });

  it('xToBuffer parses \\x escapes, doubled backslashes and plain text', () => {
    expect(util.xToBuffer('\\x01\\x02abc')).toEqual(
      Buffer.from([0x01, 0x02, 0x61, 0x62, 0x63]),
    );
    const original = Buffer.from([0x00, 0x41, 0xff, 0x0a]);
    expect(util.bufVisible(original)).toBe(false);
    expect(util.xToBuffer(util.bufToString(original))).toEqual(original);
    expect(util.xToBuffer('中文')).toEqual(Buffer.from('中文', 'utf8'));
    expect(util.xToBuffer('')).toEqual(Buffer.alloc(0));
    expect(util.xToBuffer('C:\\Users\\new')).toEqual(Buffer.from('C:\\Users\\new'));
    expect(util.xToBuffer('\\')).toEqual(Buffer.from([0x5c]));
    expect(util.xToBuffer('abc\\')).toEqual(Buffer.from('abc\\'));
    expect(util.xToBuffer('\\x5c')).toEqual(Buffer.from([0x5c]));
    expect(util.xToBuffer('\\xFF')).toEqual(Buffer.from([0xff]));
    expect(util.xToBuffer('\\x4f\\x4F')).toEqual(Buffer.from([0x4f, 0x4f]));
    expect(util.xToBuffer('\\X41')).toEqual(Buffer.from('\\X41'));
    expect(util.xToBuffer('\\x5cxe1')).toEqual(Buffer.from('\\xe1'));

    expect(util.xToBuffer('\\\\x41')).toEqual(Buffer.from('\\x41'));
    expect(util.xToBuffer('\\\\')).toEqual(Buffer.from([0x5c]));
    expect(util.xToBuffer('\\\\\\\\')).toEqual(Buffer.from([0x5c, 0x5c]));
    expect(util.xToBuffer('\\\\\\x41')).toEqual(Buffer.from([0x5c, 0x41]));
    expect(util.xToBuffer('\\\\n')).toEqual(Buffer.from([0x5c, 0x6e]));
    expect(util.xToBuffer('\\\\xaa')).toEqual(Buffer.from('\\xaa'));
  });

  it('xToBuffer round-trips hex branch output for every byte value', () => {
    for (let byte = 0; byte < 256; byte += 1) {
      const suffix = Buffer.from([byte, 0xff]);
      expect(util.bufVisible(suffix)).toBe(false);
      expect(util.xToBuffer(util.bufToString(suffix))).toEqual(suffix);

      const prefix = Buffer.from([0xff, byte]);
      expect(util.bufVisible(prefix)).toBe(false);
      expect(util.xToBuffer(util.bufToString(prefix))).toEqual(prefix);
    }
  });

  it('converts buffers to binary strings and back', () => {
    const buf = Buffer.from([0x00, 0x01, 0xff]);
    expect(util.bufToBinary(buf)).toBe('000000000000000111111111');
    expect(util.binaryStringToBuffer('000000000000000111111111')).toEqual(buf);
  });

  it('cloneObjWithBuff restores top-level Buffers', () => {
    const source = { a: 1, b: Buffer.from('hi') };
    const clone = util.cloneObjWithBuff(source);

    expect(clone.a).toBe(1);
    expect(Buffer.isBuffer(clone.b)).toBe(true);
    expect(clone.b.toString()).toBe('hi');
    expect(clone.b).not.toBe(source.b);
  });
});

describe('util hex editor round-trip (issue #1425)', () => {
  // ViewerHex displays with bufToString(buf, true) and saves with xToBuffer.
  function expectHexRoundTrip(buf) {
    expect(util.bufVisible(buf)).toBe(false);
    const shown = util.bufToString(buf);
    const saved = util.xToBuffer(shown);
    expect(saved.length).toBe(buf.length);
    expect(saved.equals(buf)).toBe(true);
    return shown;
  }

  function hexEditorSave(buf) {
    const contentDisplay = util.bufToString(buf, true);
    return { contentDisplay, saved: util.xToBuffer(contentDisplay) };
  }

  it('escapes 5C 78 in binary data so saving no longer truncates', () => {
    const prefix = Buffer.alloc(889, 0x41);
    const pattern = Buffer.concat([prefix, Buffer.from([0x5c, 0x78, 0xff])]);

    expect(util.bufVisible(pattern)).toBe(false);
    const shown = expectHexRoundTrip(pattern);
    expect(shown.endsWith('A\\\\x\\xff')).toBe(true);
    expect(shown.includes('\\x5c')).toBe(false);

    const editor = hexEditorSave(pattern);
    expect(editor.contentDisplay).toBe(shown);
    expect(editor.saved.length).toBe(892);
    expect(editor.saved.equals(pattern)).toBe(true);
  });

  it('escapes visible backslashes instead of decoding \\x as hex', () => {
    const literal = Buffer.from('\\xe1');
    expect([...literal]).toEqual([0x5c, 0x78, 0x65, 0x31]);
    expect(util.bufVisible(literal)).toBe(true);

    const editor = hexEditorSave(literal);
    expect(editor.contentDisplay).toBe('\\\\xe1');
    expect(editor.saved.equals(literal)).toBe(true);
  });

  it('keeps non-ASCII printable text readable while escaping backslashes', () => {
    const mixed = Buffer.from('中文\\xOK');
    const editor = hexEditorSave(mixed);
    expect(editor.contentDisplay).toBe('中文\\\\xOK');
    expect(editor.saved.equals(mixed)).toBe(true);
    expect(util.bufToString(Buffer.from('中文OK'), true)).toBe('中文OK');

    const printableSlashX = Buffer.concat([Buffer.alloc(20, 0x41), Buffer.from('\\xOK')]);
    const editorPrintable = hexEditorSave(printableSlashX);
    expect(editorPrintable.contentDisplay).toBe(`${'A'.repeat(20)}\\\\xOK`);
    expect(editorPrintable.saved.equals(printableSlashX)).toBe(true);
  });

  it('escapes printable backslashes for Hex view while keeping text readable', () => {
    const pathText = 'C:\\Users\\new';
    const pathBuf = Buffer.from(pathText);
    const pathEditor = hexEditorSave(pathBuf);
    expect(pathEditor.contentDisplay).toBe('C:\\\\Users\\\\new');
    expect(pathEditor.saved.equals(pathBuf)).toBe(true);

    const jsonText = '{"a":"b\\nc"}';
    const jsonBuf = Buffer.from(jsonText);
    const jsonEditor = hexEditorSave(jsonBuf);
    expect(jsonEditor.contentDisplay).toBe('{"a":"b\\\\nc"}');
    expect(jsonEditor.saved.equals(jsonBuf)).toBe(true);

    const tricky = Buffer.from('\\\\x\\x\\');
    const editorTricky = hexEditorSave(tricky);
    expect(editorTricky.contentDisplay).toBe('\\\\\\\\x\\\\x\\\\');
    expect(editorTricky.saved.equals(tricky)).toBe(true);

    [pathBuf, jsonBuf, tricky].forEach((buf) => {
      expect(util.bufToString(buf)).toBe(buf.toString('utf8'));
    });
  });

  it('does not escape printable backslashes in text mode', () => {
    const literal = Buffer.from('\\xe1');
    expect(util.bufToString(literal)).toBe('\\xe1');
    expect(Buffer.from(util.bufToString(literal))).toEqual(literal);

    const pathText = Buffer.from('C:\\Users\\new');
    expect(util.bufToString(pathText)).toBe('C:\\Users\\new');
  });

  it('round-trips redis-cli style escaped backslash sequences', () => {
    const cases = [
      Buffer.from('\\x41'),
      Buffer.from('\\n'),
      Buffer.from('\\t'),
      Buffer.from([0x5c, 0x22]),
      Buffer.from([0x5c, 0x5c]),
      Buffer.from([0x5c, 0x5c, 0x78, 0x34, 0x31]),
      Buffer.from([0xa1, 0xe2, 0x5c, 0x78, 0x61, 0x61]),
    ];

    cases.forEach((buf) => {
      const editor = hexEditorSave(buf);
      expect(editor.saved.equals(buf)).toBe(true);
    });

    const mixed = Buffer.from([0xa1, 0xe2, 0x5c, 0x78, 0x61, 0x61]);
    expect(util.bufToString(mixed)).toBe('\\xa1\\xe2\\\\xaa');
  });

  it('round-trips every byte pair through the hex branch and xToBuffer', () => {
    for (let hi = 0; hi < 256; hi += 1) {
      const buf = Buffer.alloc(512);
      for (let lo = 0; lo < 256; lo += 1) {
        buf[lo * 2] = hi;
        buf[(lo * 2) + 1] = lo;
      }
      expectHexRoundTrip(buf);
    }

    for (let byte = 0; byte < 256; byte += 1) {
      expectHexRoundTrip(Buffer.from([0x5c, byte, 0xff]));
      expectHexRoundTrip(Buffer.from([byte, 0x78, 0xff]));
    }
  });

  it('round-trips longer patterned buffers containing 5C 78', () => {
    [1, 3, 4, 17, 255, 1024, 4096].forEach((length) => {
      const buf = Buffer.allocUnsafe(length);
      for (let i = 0; i < length; i += 1) {
        buf[i] = (i * 37 + 11) % 256;
      }
      buf[length - 1] = 0xff;
      if (length > 4) {
        buf[length - 4] = 0x5c;
        buf[length - 3] = 0x78;
      }
      expectHexRoundTrip(buf);
    });

    const repeated = Buffer.from('A\\x'.repeat(500));
    const editor = hexEditorSave(repeated);
    expect(editor.contentDisplay).toBe('A\\\\x'.repeat(500));
    expect(editor.saved.equals(repeated)).toBe(true);
  });

  it('round-trips invisible bytes mixed with Chinese, digits, letters and symbols', () => {
    const mixed = Buffer.concat([
      Buffer.from('中文key_123:'),
      Buffer.from([0x00, 0x01, 0x0a, 0x1f, 0x7f]),
      Buffer.from('Hello,World!@#$%^&*()_+-=[]{};:\'",.<>?/|~`'),
      Buffer.from([0x5c, 0x78, 0xff]),
      Buffer.from('-中文-9'),
    ]);

    expect(util.bufVisible(mixed)).toBe(false);

    const shown = expectHexRoundTrip(mixed);
    expect(shown).toBe(
      '\\xe4\\xb8\\xad\\xe6\\x96\\x87key_123:'
      + '\\x00\\x01\\x0a\\x1f\\x7f'
      + 'Hello,World!@#$%^&*()_+-=[]{};:\'",.<>?/|~`'
      + '\\\\x\\xff'
      + '-\\xe4\\xb8\\xad\\xe6\\x96\\x87-9',
    );

    const editor = hexEditorSave(mixed);
    expect(editor.contentDisplay).toBe(shown);
    expect(editor.saved.length).toBe(mixed.length);
    expect(editor.saved.equals(mixed)).toBe(true);

    const controlBytes = [];
    for (let code = 0; code <= 0x1f; code += 1) {
      controlBytes.push(code);
    }
    controlBytes.push(0x7f, 0x80, 0xff);
    const controlMixed = Buffer.concat([
      Buffer.from('编号ID=42,价格=￥99.5;'),
      Buffer.from(controlBytes),
      Buffer.from('END-ok'),
    ]);

    expect(util.bufVisible(controlMixed)).toBe(false);
    const controlEditor = hexEditorSave(controlMixed);
    expect(controlEditor.contentDisplay.startsWith(
      '\\xe7\\xbc\\x96\\xe5\\x8f\\xb7ID=42,\\xe4\\xbb\\xb7\\xe6\\xa0\\xbc=\\xef\\xbf\\xa599.5;',
    )).toBe(true);
    expect(controlEditor.saved.length).toBe(controlMixed.length);
    expect(controlEditor.saved.equals(controlMixed)).toBe(true);
  });
});

describe('util string helpers', () => {
  it('cutString truncates long strings', () => {
    expect(util.cutString('hello', 3)).toBe('hel...');
    expect(util.cutString('hello', 5)).toBe('hello');
    expect(util.cutString('a'.repeat(25))).toBe(`${'a'.repeat(20)}...`);
  });

  it('isJson accepts objects and arrays only', () => {
    expect(util.isJson('{"a":1}')).toBe(true);
    expect(util.isJson('[1,2]')).toBe(true);
    expect(util.isJson('"str"')).toBe(false);
    expect(util.isJson('123')).toBe(false);
    expect(util.isJson('null')).toBe(false);
    expect(util.isJson('not json')).toBe(false);
  });

  it('isPrintableText allows tab/newline/cr and rejects other control bytes', () => {
    expect(util.isPrintableText(Buffer.from('hello\tworld\n\r'))).toBe(true);
    expect(util.isPrintableText(Buffer.from([0x20, 0x7e, 0x80]))).toBe(true);
    expect(util.isPrintableText(Buffer.from([0x00]))).toBe(false);
    expect(util.isPrintableText(Buffer.from([0x1f]))).toBe(false);
    expect(util.isPrintableText(Buffer.from([0x7f]))).toBe(false);
  });

  it('base64 encodes and decodes text', () => {
    expect(util.base64Encode('hello')).toBe('aGVsbG8=');
    expect(util.base64Decode('aGVsbG8=')).toBe('hello');
    expect(util.base64Decode(util.base64Encode('中文'))).toBe('中文');
  });

  it('humanFileSize formats sizes', () => {
    expect(util.humanFileSize()).toBe(0);
    expect(util.humanFileSize(0)).toBe(0);
    expect(util.humanFileSize(500)).toBe('500B');
    expect(util.humanFileSize(1024)).toBe('1KB');
    expect(util.humanFileSize(1536)).toBe('1.5KB');
    expect(util.humanFileSize(1024 * 1024)).toBe('1MB');
    expect(util.humanFileSize(1024 * 1024 * 1024)).toBe('1GB');
  });

  it('leftTime formats days/hours/minutes/seconds', () => {
    expect(util.leftTime(0)).toBe('');
    expect(util.leftTime(-1)).toBe('');
    expect(util.leftTime(1)).toBe('1 sec');
    expect(util.leftTime(59)).toBe('59 sec');
    expect(util.leftTime(60)).toBe('1 min, 0 sec');
    expect(util.leftTime(3600)).toBe('1 hour, 0 min, 0 sec');
    expect(util.leftTime(3661)).toBe('1 hour, 1 min, 1 sec');
    expect(util.leftTime(86400)).toBe('1 day, 0 hour, 0 min, 0 sec');
    expect(util.leftTime(90061)).toBe('1 day, 1 hour, 1 min, 1 sec');
  });
});

describe('util compression detection', () => {
  const text = Buffer.from('hello world');
  const gzip = zlib.gzipSync(text);
  const deflate = zlib.deflateSync(text);
  const deflateRaw = zlib.deflateRawSync(text);
  const brotli = zlib.brotliCompressSync(text);

  it('zippedToString decompresses each algorithm', () => {
    expect(util.zippedToString(gzip, 'gzip')).toBe('hello world');
    expect(util.zippedToString(gzip, 'unzip')).toBe('hello world');
    expect(util.zippedToString(deflate, 'deflate')).toBe('hello world');
    expect(util.zippedToString(deflateRaw, 'deflateRaw')).toBe('hello world');
    expect(util.zippedToString(brotli, 'brotli')).toBe('hello world');
    expect(util.zippedToString(Buffer.from('plain'), 'gzip')).toBe(false);
  });

  it('isGzip/isDeflate/isDeflateRaw/isBrotli detect matching payloads', () => {
    expect(util.isGzip(gzip)).toBe(true);
    expect(util.isGzip(text)).toBe(false);
    expect(util.isDeflate(deflate)).toBe(true);
    expect(util.isDeflate(text)).toBe(false);
    expect(util.isDeflateRaw(deflateRaw)).toBe(true);
    expect(util.isDeflateRaw(text)).toBe(false);
    expect(util.isBrotli(brotli)).toBe(true);
    expect(util.isBrotli(text)).toBe(false);
  });

  it('isProtobuf requires non-printable protobuf wire data', () => {
    expect(util.isProtobuf(null)).toBe(false);
    expect(util.isProtobuf(Buffer.alloc(0))).toBe(false);
    expect(util.isProtobuf(Buffer.from('hello world'))).toBe(false);
    expect(util.isProtobuf(Buffer.from([0x08, 0x96, 0x01]))).toBe(true);
    expect(util.isProtobuf(Buffer.from([0x00]))).toBe(false);
  });
});

describe('util serialization detection', () => {
  it('isPHPSerialize detects PHP serialized strings', () => {
    expect(util.isPHPSerialize('a:1:{i:0;s:1:"a";}')).toBe(true);
    expect(util.isPHPSerialize('plain text')).toBe(false);
  });

  it('isMsgpack detects msgpack payloads', () => {
    expect(util.isMsgpack(Buffer.from([0xa1, 0x61]))).toBe(true);
    expect(util.isMsgpack(Buffer.from([0xc1]))).toBe(false);
  });

  it('isPickle detects pickle payloads', () => {
    expect(util.isPickle(Buffer.from([0x80, 0x04, 0x4b, 0x07, 0x2e]))).toBe(true);
    expect(util.isPickle(Buffer.from('plain text'))).toBe(false);
  });

  it('isJavaSerialize returns false for non-java data', () => {
    expect(util.isJavaSerialize(Buffer.from('plain text'))).toBe(false);
  });
});

describe('util key tree helpers', () => {
  it('keysToList maps buffers to key list items', () => {
    const keys = [Buffer.from('a:b'), Buffer.from([0xff])];
    const list = util.keysToList(keys);

    expect(list).toEqual([
      { name: 'a:b', nameBuffer: keys[0].toJSON(), key: 'a:b' },
      { name: '\\xff', nameBuffer: keys[1].toJSON(), key: '\\xff' },
    ]);
  });

  it('keysToTree builds folders, key nodes and key counts', () => {
    const tree = util.keysToTree(
      [Buffer.from('a:b:c'), Buffer.from('a:d'), Buffer.from('x')],
      ':',
      new Set(),
    );

    expect(tree.map(node => node.name)).toEqual(['a', 'x']);
    const [folderA, keyX] = tree;
    expect(folderA.key).toBe('Fa:');
    expect(folderA.open).toBe(false);
    expect(folderA.keyCount).toBe(2);
    expect(folderA.children.map(node => node.name)).toEqual(['b', 'a:d']);

    const folderB = folderA.children[0];
    expect(folderB.key).toBe('Fa:b:');
    expect(folderB.keyCount).toBe(1);
    expect(folderB.children[0].name).toBe('a:b:c');
    expect(folderB.children[0].key).toBe('a:b:c');
    expect(Buffer.from(folderB.children[0].nameBuffer.data).toString()).toBe('a:b:c');

    expect(keyX.name).toBe('x');
    expect(keyX.key).toBe('x');
  });

  it('keysToTree sorts open folders before keys', () => {
    const keys = [Buffer.from('a:z'), Buffer.from('a:b:c')];
    const closed = util.keysToTree(keys, ':', new Set());
    const opened = util.keysToTree(keys, ':', new Set(['Fa:']));

    expect(closed[0].children.map(node => node.name)).toEqual(['a:z', 'b']);
    expect(opened[0].children.map(node => node.name)).toEqual(['b', 'a:z']);
    expect(opened[0].open).toBe(true);
    expect(opened[0].keyCount).toBe(2);
  });

  it('handles keys matching Object.prototype property names without pollution', () => {
    const keys = [
      Buffer.from('__proto__'),
      Buffer.from('__proto__:polluted'),
      Buffer.from('constructor:toString'),
      Buffer.from('hasOwnProperty:value'),
    ];
    const tree = util.keysToTree(keys, ':', new Set());

    expect(tree.map(node => node.name)).toEqual([
      '__proto__',
      '__proto__',
      'constructor',
      'hasOwnProperty',
    ]);

    const [protoKey, protoFolder, constructorFolder, hasOwnPropertyFolder] = tree;

    expect(protoKey.key).toBe('__proto__');
    expect(protoKey.children).toBeUndefined();
    expect(Buffer.from(protoKey.nameBuffer.data).toString()).toBe('__proto__');

    expect(protoFolder.key).toBe('F__proto__:');
    expect(protoFolder.children.map(node => node.name)).toEqual(['__proto__:polluted']);
    expect(protoFolder.children[0].key).toBe('__proto__:polluted');

    expect(constructorFolder.key).toBe('Fconstructor:');
    expect(constructorFolder.children.map(node => node.name)).toEqual(['constructor:toString']);

    expect(hasOwnPropertyFolder.key).toBe('FhasOwnProperty:');
    expect(hasOwnPropertyFolder.children.map(node => node.name)).toEqual(['hasOwnProperty:value']);

    expect({}.polluted).toBeUndefined();
    expect(Object.prototype).not.toHaveProperty('polluted');
    expect(Object.prototype).not.toHaveProperty('__proto__polluted');
  });

  it('sortKeysAndFolder puts folders first then sorts by name', () => {
    const nodes = [
      { name: 'k2' },
      { name: 'f2', children: [{}] },
      { name: 'f1', children: [{}] },
      { name: 'k1' },
    ];
    util.sortKeysAndFolder(nodes);
    expect(nodes.map(node => node.name)).toEqual(['f1', 'f2', 'k1', 'k2']);
  });

  it('sortByTreeNodes puts folders first then sorts by label', () => {
    const nodes = [
      { isLeaf: true, label: 'z' },
      { isLeaf: false, label: 'b' },
      { isLeaf: true, label: 'a' },
      { isLeaf: false, label: 'a' },
    ];
    util.sortByTreeNodes(nodes);
    expect(nodes.map(node => node.label)).toEqual(['a', 'b', 'a', 'z']);
    expect(nodes[0].isLeaf).toBe(false);
    expect(nodes[1].isLeaf).toBe(false);
    expect(nodes[2].isLeaf).toBe(true);
    expect(nodes[3].isLeaf).toBe(true);
  });

  it('arrayChunk splits an array into chunks', () => {
    expect(util.arrayChunk([1, 2, 3, 4, 5], 2)).toEqual([[1, 2], [3, 4], [5]]);
  });
});

describe('util.get / util.set', () => {
  it('stores and retrieves values by name', () => {
    util.set('test:key', 'value');
    expect(util.get('test:key')).toBe('value');
    expect(util.get('test:missing')).toBeUndefined();
    util.set('test:key', undefined);
  });
});

describe('util.debounce', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('calls only once after wait with the last arguments', () => {
    const fn = jest.fn();
    const debounced = util.debounce(fn, 100);

    debounced('a');
    debounced('b');
    expect(fn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(99);
    expect(fn).not.toHaveBeenCalled();

    jest.advanceTimersByTime(1);
    expect(fn).toHaveBeenCalledTimes(1);
    expect(fn).toHaveBeenCalledWith('b');
  });

  it('supports cancel', () => {
    const fn = jest.fn();
    const debounced = util.debounce(fn, 100);

    debounced('a');
    debounced.cancel();
    jest.advanceTimersByTime(100);
    expect(fn).not.toHaveBeenCalled();
  });

  it('supports immediate calls', () => {
    const fn = jest.fn();
    const debounced = util.debounce(fn, 100, true);

    debounced('a');
    expect(fn).toHaveBeenCalledWith('a');

    debounced('b');
    expect(fn).toHaveBeenCalledTimes(1);

    jest.advanceTimersByTime(100);
    expect(fn).toHaveBeenCalledTimes(1);

    debounced('c');
    expect(fn).toHaveBeenCalledTimes(2);
    expect(fn).toHaveBeenLastCalledWith('c');
  });

  it('uses the provided context', () => {
    const ctx = { value: 1 };
    let capturedThis;
    const fn = jest.fn(function capture(n) {
      capturedThis = this;
      return this.value + n;
    });
    const debounced = util.debounce(fn, 50, false, ctx);

    debounced(2);
    jest.advanceTimersByTime(50);

    expect(fn).toHaveBeenCalledWith(2);
    expect(capturedThis).toBe(ctx);
  });
});
