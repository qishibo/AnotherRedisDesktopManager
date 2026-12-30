import zlib from 'zlib';
import util from '@/util';

describe('util buffer helpers', () => {
  it('bufVisible detects printable buffers', () => {
    expect(util.bufVisible('hello')).toBe(true);
    expect(util.bufVisible(Buffer.from('hello'))).toBe(true);
    expect(util.bufVisible(Buffer.from('中文'))).toBe(true);
    expect(util.bufVisible(Buffer.from([0x80, 0xff]))).toBe(false);
  });

  it('bufToString stringifies visible buffers and treats others as hex', () => {
    expect(util.bufToString('hello')).toBe('hello');
    expect(util.bufToString(Buffer.from('hello'))).toBe('hello');
    expect(util.bufToString(Buffer.from([0x80]))).toBe('\\x80');
    expect(util.bufToString(Buffer.from([0x00, 0x41, 0xff]), true)).toBe('\\x00A\\xff');
  });

  it('bufToHex keeps printable ASCII and escapes the rest', () => {
    expect(util.bufToHex(Buffer.from([0x20, 0x7e]))).toBe(' ~');
    expect(util.bufToHex(Buffer.from([0x00, 0x0a, 0x1f, 0x7f, 0xff])))
      .toBe('\\x00\\x0a\\x1f\\x7f\\xff');
  });

  it('bufToQuotation wraps text in quotes and escapes double quotes', () => {
    expect(util.bufToQuotation(Buffer.from('hello'))).toBe('"hello"');
    expect(util.bufToQuotation(Buffer.from('a"b'))).toBe('"a\\"b"');
  });

  it('xToBuffer parses \\x escapes and plain text', () => {
    expect(util.xToBuffer('\\x01\\x02abc')).toEqual(
      Buffer.from([0x01, 0x02, 0x61, 0x62, 0x63]),
    );
    const original = Buffer.from([0x00, 0x41, 0xff, 0x0a]);
    expect(util.xToBuffer(util.bufToHex(original))).toEqual(original);
    expect(util.xToBuffer('中文')).toEqual(Buffer.from('中文', 'utf8'));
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
