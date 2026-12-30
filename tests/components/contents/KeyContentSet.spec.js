/**
 * @jest-environment jsdom
 */
import { EventEmitter } from 'events';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentSet from '@/components/contents/KeyContentSet.vue';

jest.mock('@/components/FormatViewer', () => ({
  name: 'FormatViewer',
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
    sscanBufferStream: jest.fn(() => stream),
    scard: jest.fn(() => new Promise(() => {})),
    sadd: jest.fn(() => Promise.resolve(1)),
    srem: jest.fn(() => Promise.resolve(1)),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentSet, {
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

describe('KeyContentSet', () => {
  it('initializes scan stream and total on mount', () => {
    const client = createClient({ scard: jest.fn(() => Promise.resolve(3)) });
    const { wrapper } = mountViewer({ client });
    const stream = client.sscanBufferStream.mock.results[0].value;

    expect(client.sscanBufferStream).toHaveBeenCalledWith(
      Buffer.from('key'),
      { match: '*', count: 200 },
    );
    expect(client.scard).toHaveBeenCalledWith(Buffer.from('key'));

    wrapper.vm.pageSize = 2;
    stream.emit('data', [Buffer.from('a'), Buffer.from('b')]);
    expect(wrapper.vm.setData.map(item => item.value.toString())).toEqual(['a', 'b']);
    expect(stream.pause).toHaveBeenCalled();
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('updates total after scard resolves', async () => {
    const { client, wrapper } = mountViewer({
      client: createClient({ scard: jest.fn(() => Promise.resolve(3)) }),
    });
    await flush();
    expect(wrapper.vm.total).toBe(3);
  });

  it('marks loading finished on stream end and reports stream error', () => {
    const client = createClient();
    const { wrapper, $message } = mountViewer({ client });
    const stream = client.sscanBufferStream.mock.results[0].value;

    stream.emit('end');
    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');

    stream.emit('error', new Error('stream failed'));
    expect($message.error).toHaveBeenCalledWith('stream failed');
  });

  it('uses search page size when filtering', () => {
    const client = createClient();
    const { wrapper } = mountViewer({ client });
    wrapper.vm.filterValue = 'foo';
    wrapper.vm.resetTable();
    wrapper.vm.initScanStream();

    expect(wrapper.vm.getScanMatch()).toBe('*foo*');
    expect(client.sscanBufferStream).toHaveBeenLastCalledWith(
      Buffer.from('key'),
      { match: '*foo*', count: 2000 },
    );
  });

  it('resetTable pauses stream and clears state', () => {
    const client = createClient();
    const { wrapper } = mountViewer({ client });
    const stream = client.sscanBufferStream.mock.results[0].value;
    wrapper.vm.setData = [{ value: Buffer.from('a') }];
    wrapper.vm.oneTimeListLength = 5;
    wrapper.vm.loadMoreDisable = true;

    wrapper.vm.resetTable();

    expect(stream.pause).toHaveBeenCalled();
    expect(wrapper.vm.setData).toEqual([]);
    expect(wrapper.vm.scanStream).toBeNull();
    expect(wrapper.vm.oneTimeListLength).toBe(0);
    expect(wrapper.vm.loadMoreDisable).toBe(false);
  });

  it('initShow(false) resumes existing stream', () => {
    const client = createClient();
    const { wrapper } = mountViewer({ client });
    const stream = client.sscanBufferStream.mock.results[0].value;
    wrapper.vm.setData = [{ value: Buffer.from('a') }];
    wrapper.vm.oneTimeListLength = 5;
    client.scard.mockClear();

    wrapper.vm.initShow(false);

    expect(stream.resume).toHaveBeenCalled();
    expect(wrapper.vm.oneTimeListLength).toBe(0);
    expect(wrapper.vm.setData).toHaveLength(1);
    expect(client.scard).toHaveBeenCalledTimes(1);
  });

  it('opens edit dialog with cloned row and correct title', () => {
    const { wrapper } = mountViewer();
    const row = { value: Buffer.from('old') };

    wrapper.vm.showEditDialog(row);
    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.editLineItem).not.toBe(row);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
  });

  it('editLine ignores empty and unchanged values', () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);
    wrapper.vm.editLine();
    expect(client.sadd).not.toHaveBeenCalled();

    const row = { value: Buffer.from('same') };
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.editDialog = true;
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('same'));
    wrapper.vm.editLine();
    expect(wrapper.vm.editDialog).toBe(false);
    expect(client.sadd).not.toHaveBeenCalled();
  });

  it('editLine adds new member after sadd succeeds', async () => {
    const { wrapper, client, $message } = mountViewer();
    const value = Buffer.from('new');
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => value);

    wrapper.vm.editLine();
    await flush();

    expect(client.sadd).toHaveBeenCalledWith(Buffer.from('key'), value);
    expect(wrapper.vm.setData).toEqual([{ value }]);
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine reports value exists when sadd returns 0', async () => {
    const client = createClient({ sadd: jest.fn(() => Promise.resolve(0)) });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('dup'));

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith({
      message: 'message.value_exists',
      duration: 1000,
    });
  });

  it('editLine replaces member and removes old value', async () => {
    const { wrapper, client, $message } = mountViewer();
    const oldValue = Buffer.from('old');
    const newValue = Buffer.from('new');
    const row = { value: oldValue };
    wrapper.vm.setData = [row];
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => newValue);

    wrapper.vm.editLine();
    await flush();

    expect(client.sadd).toHaveBeenCalledWith(Buffer.from('key'), newValue);
    expect(client.srem).toHaveBeenCalledWith(Buffer.from('key'), oldValue);
    expect(wrapper.vm.setData[0]).toEqual({ value: newValue });
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine reports sadd error', async () => {
    const client = createClient({
      sadd: jest.fn(() => Promise.reject(new Error('sadd failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('v'));

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('sadd failed');
  });

  it('deleteLine removes member after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    const row = { value: Buffer.from('v') };
    wrapper.vm.setData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.srem).toHaveBeenCalledWith(Buffer.from('key'), row.value);
    expect(wrapper.vm.setData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalled();
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    wrapper.vm.deleteLine({ value: Buffer.from('v') });
    await flush();

    expect(client.srem).not.toHaveBeenCalled();
  });

  it('dumpCommand copies SADD command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.dumpCommand({ value: Buffer.from('v') });

    expect($util.copyToClipboard).toHaveBeenCalledWith('SADD "key" "v"');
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
});
