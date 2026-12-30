/**
 * @jest-environment jsdom
 */
import { EventEmitter } from 'events';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentHash from '@/components/contents/KeyContentHash.vue';

jest.mock('@/components/FormatViewer', () => ({
  name: 'FormatViewer',
  template: '<div />',
}));
jest.mock('@/components/InputBinary', () => ({
  name: 'InputBinary',
  template: '<div />',
}));
jest.mock('vxe-table', () => ({
  VxeTable: {
    name: 'VxeTable',
    template: '<div><slot /></div>',
    methods: { scrollTo() {} },
  },
  VxeColumn: { name: 'VxeColumn', template: '<div><slot /></div>' },
}));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function createStream() {
  const stream = new EventEmitter();
  stream.pause = jest.fn();
  stream.resume = jest.fn();
  return stream;
}

function createClient(overrides = {}) {
  const stream = createStream();
  return {
    ardmInfo: { redis_version: '7.2.0' },
    hscanBufferStream: jest.fn(() => stream),
    hlen: jest.fn(() => new Promise(() => {})),
    hset: jest.fn(() => Promise.resolve(1)),
    hdel: jest.fn(() => Promise.resolve(1)),
    call: jest.fn(() => Promise.resolve([])),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentHash, {
    propsData: {
      client,
      redisKey: Buffer.from('key'),
      ...(options.props || {}),
    },
    stubs: {
      'el-button': true,
      'el-dialog': true,
      'el-form': true,
      'el-form-item': true,
      'el-row': true,
      'el-col': true,
      'el-input': true,
    },
    mocks: {
      $util,
      $message,
      $confirm,
      $t: key => key,
    },
  });

  return { wrapper, client, $message, $util, $confirm };
}

describe('KeyContentHash', () => {
  it('computes ttlSupport from redis or valkey version', () => {
    const { wrapper, client } = mountViewer();
    expect(wrapper.vm.ttlSupport).toBe(false);

    client.ardmInfo.redis_version = '7.4.0';
    expect(wrapper.vm.ttlSupport).toBe(true);

    client.ardmInfo = { valkey_version: '9.0.0', redis_version: '7.2.0' };
    expect(wrapper.vm.ttlSupport).toBe(true);

    client.ardmInfo = { valkey_version: '8.1.0', redis_version: '7.4.0' };
    expect(wrapper.vm.ttlSupport).toBe(false);
  });

  it('initializes scan stream and parses field value pairs', () => {
    const client = createClient();
    const { wrapper } = mountViewer({ client });
    const stream = client.hscanBufferStream.mock.results[0].value;

    expect(client.hscanBufferStream).toHaveBeenCalledWith(
      Buffer.from('key'),
      { match: '*', count: 200 },
    );

    wrapper.vm.pageSize = 2;
    stream.emit('data', [
      Buffer.from('f1'), Buffer.from('v1'),
      Buffer.from('f2'), Buffer.from('v2'),
    ]);

    expect(wrapper.vm.hashData).toHaveLength(2);
    expect(wrapper.vm.hashData[0]).toEqual({
      key: Buffer.from('f1'),
      value: Buffer.from('v1'),
      ttl: -1,
    });
    expect(stream.pause).toHaveBeenCalled();
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('sets total from hlen', async () => {
    const client = createClient({ hlen: jest.fn(() => Promise.resolve(4)) });
    const { wrapper } = mountViewer({ client });
    await flush();

    expect(wrapper.vm.total).toBe(4);
  });

  it('loads field TTLs when ttlSupport is enabled', async () => {
    const client = createClient({
      ardmInfo: { redis_version: '7.4.0' },
      call: jest.fn(() => Promise.resolve([100, -1])),
    });
    const { wrapper } = mountViewer({ client });
    const stream = client.hscanBufferStream.mock.results[0].value;
    wrapper.vm.pageSize = 2;

    stream.emit('data', [Buffer.from('f1'), Buffer.from('v1'), Buffer.from('f2'), Buffer.from('v2')]);
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'HTTL',
      Buffer.from('key'),
      'FIELDS',
      2,
      Buffer.from('f1'),
      Buffer.from('f2'),
    );
    expect(wrapper.vm.hashData[0].ttl).toBe(100);
    expect(wrapper.vm.hashData[1].ttl).toBe(-1);
  });

  it('handles stream end, error and reset', () => {
    const client = createClient();
    const { wrapper, $message } = mountViewer({ client });
    const stream = client.hscanBufferStream.mock.results[0].value;

    stream.emit('end');
    expect(wrapper.vm.loadMoreDisable).toBe(true);

    stream.emit('error', new Error('hash failed'));
    expect($message.error).toHaveBeenCalledWith('hash failed');

    wrapper.vm.hashData = [{ key: Buffer.from('f') }];
    wrapper.vm.resetTable();
    expect(stream.pause).toHaveBeenCalled();
    expect(wrapper.vm.hashData).toEqual([]);
    expect(wrapper.vm.scanStream).toBeNull();
  });

  it('uses search page size when filter is set', () => {
    const client = createClient();
    const { wrapper } = mountViewer({ client });
    wrapper.vm.filterValue = 'foo';
    wrapper.vm.resetTable();
    wrapper.vm.initScanStream();

    expect(wrapper.vm.getScanMatch()).toBe('*foo*');
    expect(client.hscanBufferStream).toHaveBeenLastCalledWith(
      Buffer.from('key'),
      { match: '*foo*', count: 2000 },
    );
  });

  it('shows edit dialog title and clones row', () => {
    const { wrapper } = mountViewer();
    const row = { key: Buffer.from('f'), value: Buffer.from('v') };

    wrapper.vm.showEditDialog(row);
    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.editLineItem).not.toBe(row);
    expect(wrapper.vm.editLineItem.key.equals(Buffer.from('f'))).toBe(true);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
  });

  it('editLine ignores missing field or value', () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('v'));
    wrapper.vm.editLineItem = {};
    wrapper.vm.editLine();
    expect(client.hset).not.toHaveBeenCalled();

    wrapper.vm.editLineItem = { key: Buffer.from('f') };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);
    wrapper.vm.editLine();
    expect(client.hset).not.toHaveBeenCalled();
  });

  it('editLine adds new hash field', async () => {
    const { wrapper, client, $message } = mountViewer();
    const key = Buffer.from('f');
    const value = Buffer.from('v');
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { key, value, ttl: -1 };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => value);

    wrapper.vm.editLine();
    await flush();

    expect(client.hset).toHaveBeenCalledWith(Buffer.from('key'), key, value);
    expect(wrapper.vm.hashData).toHaveLength(1);
    expect(wrapper.vm.hashData[0]).toEqual({ key, value, ttl: -1 });
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine edits field, removes old key and sets TTL', async () => {
    const client = createClient({
      ardmInfo: { redis_version: '7.4.0' },
      hset: jest.fn(() => Promise.resolve(0)),
      call: jest.fn(() => Promise.resolve(1)),
    });
    const { wrapper, $message } = mountViewer({ client });
    const oldRow = { key: Buffer.from('old'), value: Buffer.from('oldv'), ttl: -1 };
    const newKey = Buffer.from('new');
    const newValue = Buffer.from('newv');
    wrapper.vm.hashData = [oldRow];
    wrapper.vm.beforeEditItem = oldRow;
    wrapper.vm.editLineItem = { key: newKey, value: newValue, ttl: '30' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => newValue);

    wrapper.vm.editLine();
    await flush();

    expect(client.hset).toHaveBeenCalledWith(Buffer.from('key'), newKey, newValue);
    expect(client.hdel).toHaveBeenCalledWith(Buffer.from('key'), oldRow.key);
    expect(client.call).toHaveBeenCalledWith(
      'HEXPIRE', Buffer.from('key'), 30, 'FIELDS', 1, newKey,
    );
    expect(wrapper.vm.hashData[0]).toEqual({
      key: newKey, value: newValue, ttl: 30,
    });
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('editLine reports hset error', async () => {
    const client = createClient({
      hset: jest.fn(() => Promise.reject(new Error('hset failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { key: Buffer.from('f'), ttl: -1 };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('v'));

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('hset failed');
  });

  it('deleteLine removes field after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    const row = { key: Buffer.from('f'), value: Buffer.from('v') };
    wrapper.vm.hashData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.hdel).toHaveBeenCalledWith(Buffer.from('key'), row.key);
    expect(wrapper.vm.hashData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalled();
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    wrapper.vm.deleteLine({ key: Buffer.from('f') });
    await flush();

    expect(client.hdel).not.toHaveBeenCalled();
  });

  it('dumpCommand copies HSET command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.dumpCommand({
      key: Buffer.from('f'),
      value: Buffer.from('v'),
    });

    expect($util.copyToClipboard).toHaveBeenCalledWith('HSET "key" "f" "v"');
    expect($message.success).toHaveBeenCalled();
  });

  it('openDialog auto formats viewer on next tick', async () => {
    const { wrapper } = mountViewer();
    const autoFormat = jest.fn();
    wrapper.vm.$refs.formatViewer.autoFormat = autoFormat;

    wrapper.vm.openDialog();
    await wrapper.vm.$nextTick();

    expect(autoFormat).toHaveBeenCalled();
  });

  it('initShow(false) resumes existing scan stream', () => {
    const client = createClient();
    const { wrapper } = mountViewer({ client });
    const stream = client.hscanBufferStream.mock.results[0].value;
    wrapper.vm.hashData = [{ key: Buffer.from('f') }];
    wrapper.vm.oneTimeListLength = 5;

    wrapper.vm.initShow(false);

    expect(stream.resume).toHaveBeenCalled();
    expect(wrapper.vm.oneTimeListLength).toBe(0);
    expect(wrapper.vm.hashData).toHaveLength(1);
  });
});
