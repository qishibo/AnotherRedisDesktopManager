/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentList from '@/components/contents/KeyContentList.vue';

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

function createClient(overrides = {}) {
  return {
    lrangeBuffer: jest.fn(() => new Promise(() => {})),
    llen: jest.fn(() => new Promise(() => {})),
    linsert: jest.fn(() => Promise.resolve(1)),
    lrem: jest.fn(() => Promise.resolve(1)),
    rpush: jest.fn(() => Promise.resolve(1)),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentList, {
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

describe('KeyContentList', () => {
  it('loads list items and total in initShow', async () => {
    const client = createClient({
      lrangeBuffer: jest.fn()
        .mockResolvedValueOnce([Buffer.from('a'), Buffer.from('b')])
        .mockResolvedValueOnce([]),
      llen: jest.fn(() => Promise.resolve(5)),
    });
    const { wrapper } = mountViewer({ client });
    await flush();
    await flush();

    expect(client.lrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), 0, 199,
    ]);
    expect(wrapper.vm.listData.map(item => item.value.toString())).toEqual(['a', 'b']);
    expect(wrapper.vm.total).toBe(5);
    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('listScan filters items and uses search page size', async () => {
    const client = createClient({
      lrangeBuffer: jest.fn(() => new Promise(() => {})),
    });
    const { wrapper } = mountViewer({ client });
    client.lrangeBuffer
      .mockResolvedValueOnce([Buffer.from('apple'), Buffer.from('banana'), Buffer.from('apricot')])
      .mockResolvedValueOnce([]);
    wrapper.vm.filterValue = 'ap';
    wrapper.vm.listScan();
    await flush();
    await flush();

    expect(client.lrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), 0, 1999,
    ]);
    expect(wrapper.vm.listData.map(item => item.value.toString())).toEqual(['apple', 'apricot']);
  });

  it('loadMore increments page index and sets loading icon', () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.loadMore();

    expect(wrapper.vm.pageIndex).toBe(1);
    expect(wrapper.vm.loadingIcon).toBe('el-icon-loading');
    expect(client.lrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), 200, 399,
    ]);
  });

  it('reports listScan error', async () => {
    const client = createClient({
      lrangeBuffer: jest.fn(() => Promise.reject(new Error('scan failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.loadMore();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect($message.error).toHaveBeenCalledWith('scan failed');
  });

  it('opens edit dialog with cloned row and correct title', () => {
    const { wrapper } = mountViewer();
    const row = { value: Buffer.from('old') };

    wrapper.vm.showEditDialog(row);
    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.editLineItem).not.toBe(row);
    expect(wrapper.vm.editLineItem.value.equals(Buffer.from('old'))).toBe(true);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
  });

  it('editLine ignores empty content and unchanged content', () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);
    wrapper.vm.editLine();
    expect(client.linsert).not.toHaveBeenCalled();

    const before = { value: Buffer.from('same') };
    wrapper.vm.beforeEditItem = before;
    wrapper.vm.editDialog = true;
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('same'));
    wrapper.vm.editLine();
    expect(wrapper.vm.editDialog).toBe(false);
    expect(client.linsert).not.toHaveBeenCalled();
  });

  it('editLine replaces existing value with linsert and lrem', async () => {
    const { wrapper, client, $message } = mountViewer();
    const oldValue = Buffer.from('old');
    const newValue = Buffer.from('new');
    const row = { value: oldValue };
    wrapper.vm.listData = [row];
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => newValue);

    wrapper.vm.editLine();
    await flush();

    expect(client.linsert).toHaveBeenCalledWith(
      Buffer.from('key'), 'AFTER', oldValue, newValue,
    );
    expect(client.lrem).toHaveBeenCalledWith(Buffer.from('key'), 1, oldValue);
    expect(wrapper.vm.listData[0]).toEqual({ value: newValue });
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('editLine reports error when old value no longer exists', async () => {
    const client = createClient({
      linsert: jest.fn(() => Promise.resolve(-1)),
    });
    const { wrapper, $message } = mountViewer({ client });
    const row = { value: Buffer.from('old') };
    wrapper.vm.listData = [row];
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('new'));

    wrapper.vm.editLine();
    await flush();

    expect(client.lrem).not.toHaveBeenCalled();
    expect($message.error).toHaveBeenCalledWith({
      message: 'message.modify_failed, message.value_not_exists',
      duration: 2000,
    });
  });

  it('editLine adds new item with rpush', async () => {
    const { wrapper, client, $message } = mountViewer();
    const value = Buffer.from('new');
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => value);

    wrapper.vm.editLine();
    await flush();

    expect(client.rpush).toHaveBeenCalledWith(Buffer.from('key'), value);
    expect(wrapper.vm.listData).toEqual([{ value }]);
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('deleteLine removes item after confirm', async () => {
    const { wrapper, client, $confirm, $message } = mountViewer();
    const row = { value: Buffer.from('v') };
    wrapper.vm.listData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect($confirm).toHaveBeenCalled();
    expect(client.lrem).toHaveBeenCalledWith(Buffer.from('key'), 1, row.value);
    expect(wrapper.vm.listData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalled();
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    wrapper.vm.deleteLine({ value: Buffer.from('v') });
    await flush();

    expect(client.lrem).not.toHaveBeenCalled();
  });

  it('deleteLine reports delete failed when lrem returns 0', async () => {
    const client = createClient({ lrem: jest.fn(() => Promise.resolve(0)) });
    const { wrapper, $message } = mountViewer({ client });
    const row = { value: Buffer.from('v') };
    wrapper.vm.listData = [row];

    wrapper.vm.deleteLine(row);
    await flush();

    expect($message.error).toHaveBeenCalledWith({
      message: 'message.delete_failed',
      duration: 1000,
    });
  });

  it('dumpCommand copies RPUSH command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.dumpCommand({ value: Buffer.from('v') });

    expect($util.copyToClipboard).toHaveBeenCalledWith('RPUSH "key" "v"');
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

  it('beforeDestroy cancels ongoing scan', () => {
    const { wrapper } = mountViewer();
    wrapper.destroy();
    expect(wrapper.vm.cancelScanning).toBe(true);
  });
});
