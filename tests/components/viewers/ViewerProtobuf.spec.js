/**
 * @jest-environment jsdom
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import protobuf from 'protobufjs';
import { shallowMount } from '@vue/test-utils';
import storage from '@/storage';
import ViewerProtobuf from '@/components/viewers/ViewerProtobuf.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

jest.mock('electron', () => ({
  remote: {
    dialog: {
      showOpenDialog: jest.fn(),
    },
    app: {
      startAccessingSecurityScopedResource: jest.fn(),
    },
  },
}));

jest.mock('@/storage', () => ({
  getProtobufProfileByRedisKey: jest.fn(),
  bindProtobufProfile: jest.fn(),
  unbindProtobufProfile: jest.fn(),
}));

const { dialog, app } = require('electron').remote;

const redisKey = Buffer.from('test:key');
const keyHex = redisKey.toString('hex');

let tmpDir;
let protoPath;
let Person;
let personBuffer;

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ardm-protobuf-viewer-'));
  protoPath = path.join(tmpDir, 'person.proto');
  fs.writeFileSync(protoPath, [
    'syntax = "proto3";',
    'package test;',
    'message Person {',
    '  string name = 1;',
    '  int32 age = 2;',
    '}',
  ].join('\n'));

  const root = await protobuf.load(protoPath);
  Person = root.lookupType('test.Person');
  personBuffer = Buffer.from(
    Person.encode(Person.fromObject({ name: 'Tom', age: 3 })).finish(),
  );
});

afterAll(() => {
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

async function waitFor(predicate, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for condition');
}

function mountViewer(props = {}, rawContent = '{"name":"Jerry","age":4}') {
  const getRawContent = jest.fn(() => rawContent);
  const $message = { error: jest.fn() };
  const wrapper = shallowMount(ViewerProtobuf, {
    propsData: {
      content: personBuffer,
      redisKey,
      ...props,
    },
    stubs: {
      'el-select': true,
      'el-option': true,
      'el-button': true,
      JsonEditor: {
        name: 'JsonEditor',
        template: '<div><slot /></div>',
        props: ['content', 'readOnly'],
        methods: { getRawContent },
      },
    },
    mocks: {
      $t: key => key,
      $message,
    },
  });

  return { wrapper, getRawContent, $message };
}

beforeEach(() => {
  jest.clearAllMocks();
  storage.getProtobufProfileByRedisKey.mockReturnValue(null);
  app.startAccessingSecurityScopedResource.mockReturnValue(jest.fn());
  dialog.showOpenDialog.mockResolvedValue({ canceled: true });
});

describe('ViewerProtobuf', () => {
  it('starts with Rawproto type and does not restore missing binding', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.selectedType).toBe('Rawproto');
    expect(wrapper.vm.types).toEqual(['Rawproto']);
    expect(wrapper.vm.proto).toEqual([]);
    expect(storage.getProtobufProfileByRedisKey).toHaveBeenCalledWith(keyHex);
    expect(storage.unbindProtobufProfile).not.toHaveBeenCalled();
  });

  it('decodes Rawproto content with getData', () => {
    const { wrapper } = mountViewer({
      content: Buffer.from([0x08, 0x96, 0x01]),
    });

    expect(wrapper.vm.newContent).toEqual([{ 1: 150 }]);
  });

  it('loads proto files, selects matching type and decodes content', async () => {
    const { wrapper } = mountViewer({ content: personBuffer });

    const loaded = await wrapper.vm.loadProtoFiles([protoPath], [], false);

    expect(loaded).toBe(true);
    expect(wrapper.vm.proto).toEqual([protoPath]);
    expect(wrapper.vm.types).toContain('.test.Person');
    expect(wrapper.vm.selectedType).toBe('.test.Person');
    expect(wrapper.vm.newContent).toEqual({ name: 'Tom', age: 3 });
    expect(storage.bindProtobufProfile).not.toHaveBeenCalled();
  });

  it('persists binding when proto files are loaded with persist=true', async () => {
    const { wrapper } = mountViewer({ content: personBuffer });

    const loaded = await wrapper.vm.loadProtoFiles([protoPath], ['bookmark'], true);

    expect(loaded).toBe(true);
    expect(storage.bindProtobufProfile).toHaveBeenCalledWith(keyHex, {
      name: 'person.proto',
      paths: [protoPath],
      bookmarks: ['bookmark'],
    });
  });

  it('restores saved proto binding on mount', async () => {
    storage.getProtobufProfileByRedisKey.mockReturnValue({
      paths: [protoPath],
      bookmarks: [],
    });
    const { wrapper } = mountViewer({ content: personBuffer });

    await waitFor(() => wrapper.vm.proto.length > 0);

    expect(wrapper.vm.selectedType).toBe('.test.Person');
    expect(wrapper.vm.newContent).toEqual({ name: 'Tom', age: 3 });
  });

  it('reports error and clears binding when restored proto file is missing', async () => {
    const missing = path.join(tmpDir, 'missing.proto');
    const { wrapper, $message } = mountViewer();

    const loaded = await wrapper.vm.loadProtoFiles([missing], [], false);

    expect(loaded).toBe(false);
    expect($message.error).toHaveBeenCalledWith(
      'Proto file not found, please reselect: missing.proto',
    );
    expect(storage.unbindProtobufProfile).toHaveBeenCalledWith(keyHex);
  });

  it('reports error when proto file fails to load', async () => {
    const badProto = path.join(tmpDir, 'bad.proto');
    fs.writeFileSync(badProto, 'this is not valid proto');
    const { wrapper, $message } = mountViewer();

    const loaded = await wrapper.vm.loadProtoFiles([badProto], [], false);

    expect(loaded).toBe(false);
    expect($message.error).toHaveBeenCalledWith(
      expect.stringContaining('Fail to load proto:'),
    );
    expect(storage.unbindProtobufProfile).toHaveBeenCalledWith(keyHex);
  });

  it('returns false immediately when no paths are provided', async () => {
    const { wrapper } = mountViewer();

    await expect(wrapper.vm.loadProtoFiles([], [], false)).resolves.toBe(false);
  });

  it('applies and releases security scoped bookmarks when loading', async () => {
    const close = jest.fn();
    app.startAccessingSecurityScopedResource.mockReturnValue(close);
    const { wrapper } = mountViewer({ content: personBuffer });

    await wrapper.vm.loadProtoFiles([protoPath], ['bm1', 'bm2'], false);

    expect(app.startAccessingSecurityScopedResource).toHaveBeenCalledTimes(2);
    expect(app.startAccessingSecurityScopedResource).toHaveBeenCalledWith('bm1');
    expect(app.startAccessingSecurityScopedResource).toHaveBeenCalledWith('bm2');
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('reports error but keeps loading when bookmark access throws', async () => {
    app.startAccessingSecurityScopedResource.mockImplementation(() => {
      throw new Error('bookmark denied');
    });
    const { wrapper, $message } = mountViewer({ content: personBuffer });

    const loaded = await wrapper.vm.loadProtoFiles([protoPath], ['bm1'], false);

    expect(loaded).toBe(true);
    expect($message.error).toHaveBeenCalledWith('bookmark denied');
  });

  it('getContent requires proto root', () => {
    const { wrapper, $message } = mountViewer();

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('Select a correct .proto file');
  });

  it('getContent requires a concrete type (not Rawproto)', async () => {
    const { wrapper, $message } = mountViewer({ content: personBuffer });
    await wrapper.vm.loadProtoFiles([protoPath], [], false);
    wrapper.vm.selectedType = 'Rawproto';

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('Select a correct Type to encode');
  });

  it('getContent encodes edited JSON back to protobuf bytes', async () => {
    const { wrapper } = mountViewer({ content: personBuffer });
    await wrapper.vm.loadProtoFiles([protoPath], [], false);

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result) || result instanceof Uint8Array).toBe(true);
    expect(Person.toObject(Person.decode(result))).toEqual({ name: 'Jerry', age: 4 });
  });

  it('getContent reports error for invalid JSON raw content', async () => {
    const { wrapper, $message } = mountViewer(
      { content: personBuffer },
      'not json',
    );
    await wrapper.vm.loadProtoFiles([protoPath], [], false);

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('message.json_format_failed');
  });

  it('getContent reports verify failure for invalid message', async () => {
    const { wrapper, $message } = mountViewer({ content: personBuffer });
    await wrapper.vm.loadProtoFiles([protoPath], [], false);
    wrapper.vm.protoRoot = {
      lookupType: () => ({
        fromObject: content => content,
        verify: () => 'bad field',
        encode: jest.fn(),
      }),
    };

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('Proto Verify Failed: bad field');
  });

  it('getContent reports encode failure', async () => {
    const { wrapper, $message } = mountViewer({ content: personBuffer });
    await wrapper.vm.loadProtoFiles([protoPath], [], false);
    wrapper.vm.protoRoot = {
      lookupType: () => ({
        fromObject: content => content,
        verify: () => null,
        encode: () => {
          throw new Error('encode boom');
        },
      }),
    };

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('Proto Encode Failed: encode boom');
  });

  it('copyContent returns JSON string of decoded content', async () => {
    const { wrapper } = mountViewer({ content: personBuffer });
    await wrapper.vm.loadProtoFiles([protoPath], [], false);

    expect(wrapper.vm.copyContent()).toBe(
      JSON.stringify({ name: 'Tom', age: 3 }),
    );
  });

  it('clearProto clears binding and resets state', async () => {
    const { wrapper } = mountViewer({ content: personBuffer });
    await wrapper.vm.loadProtoFiles([protoPath], [], false);

    wrapper.vm.clearProto();

    expect(storage.unbindProtobufProfile).toHaveBeenCalledWith(keyHex);
    expect(wrapper.vm.proto).toEqual([]);
    expect(wrapper.vm.protoRoot).toBeNull();
    expect(wrapper.vm.types).toEqual(['Rawproto']);
    expect(wrapper.vm.selectedType).toBe('Rawproto');
  });

  it('selectProto does nothing when dialog is canceled', async () => {
    const { wrapper } = mountViewer();

    wrapper.vm.selectProto();
    await Promise.resolve();
    await Promise.resolve();

    expect(dialog.showOpenDialog).toHaveBeenCalledWith({
      securityScopedBookmarks: true,
      properties: ['openFile', 'multiSelections'],
      filters: [{ name: '.proto', extensions: ['proto'] }],
    });
    expect(wrapper.vm.proto).toEqual([]);
  });

  it('selectProto loads selected files and persists binding', async () => {
    dialog.showOpenDialog.mockResolvedValue({
      canceled: false,
      filePaths: [protoPath],
      bookmarks: [],
    });
    const { wrapper } = mountViewer({ content: personBuffer });

    wrapper.vm.selectProto();
    await waitFor(() => wrapper.vm.proto.length > 0);

    expect(wrapper.vm.selectedType).toBe('.test.Person');
    expect(storage.bindProtobufProfile).toHaveBeenCalledWith(keyHex, {
      name: 'person.proto',
      paths: [protoPath],
      bookmarks: [],
    });
  });

  it('selectProto reports dialog error', async () => {
    dialog.showOpenDialog.mockRejectedValue(new Error('dialog failed'));
    const { wrapper, $message } = mountViewer();

    wrapper.vm.selectProto();
    await waitFor(() => $message.error.mock.calls.length > 0);

    expect($message.error).toHaveBeenCalledWith('dialog failed');
  });

  it('pickBestType falls back to first type that decodes but does not round-trip', () => {
    const { wrapper } = mountViewer({ content: Buffer.from([1, 2]) });
    wrapper.vm.types = ['Rawproto', '.A', '.B'];
    wrapper.vm.protoRoot = {
      lookupType: (name) => {
        if (name === '.A') {
          return {
            decode: () => {
              throw new Error('cannot decode');
            },
          };
        }
        return {
          decode: () => ({}),
          encode: () => ({ finish: () => Buffer.from([9]) }),
        };
      },
    };

    expect(wrapper.vm.pickBestType()).toBe('.B');
  });
});
