/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentArray from '@/components/contents/KeyContentArray.vue';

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
    call: jest.fn(() => new Promise(() => {})),
    callBuffer: jest.fn(() => new Promise(() => {})),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentArray, {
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
      'el-table': true,
      'el-table-column': true,
    },
    mocks: {
      $util,
      $message,
      $confirm,
      $t: key => key,
    },
  });

  if (wrapper.vm.$refs.contentTable) {
    wrapper.vm.$refs.contentTable.scrollTo = jest.fn();
  }

  return { wrapper, client, $message, $util, $confirm };
}

describe('KeyContentArray', () => {
  it('parses ARINFO into infoDict and total', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve(['count', '5', 'max_index', '4'])),
    });
    const { wrapper } = mountViewer({ client });
    await flush();

    expect(client.call).toHaveBeenCalledWith('ARINFO', Buffer.from('key'));
    expect(wrapper.vm.infoDict).toEqual({ count: '5', max_index: '4' });
    expect(wrapper.vm.total).toBe(5);
  });

  it('loads array items with ARSCAN after info', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve(['count', '2'])),
      callBuffer: jest.fn(() => Promise.resolve([
        [Buffer.from('0'), Buffer.from('a')],
        [Buffer.from('1'), Buffer.from('b')],
      ])),
    });
    const { wrapper } = mountViewer({ client });
    await flush();
    await flush();

    expect(client.callBuffer).toHaveBeenCalledWith(
      'ARSCAN',
      Buffer.from('key'),
      0,
      1e8,
      'LIMIT',
      200,
    );
    expect(wrapper.vm.arrayData).toEqual([
      { index: 0, value: Buffer.from('a') },
      { index: 1, value: Buffer.from('b') },
    ]);
    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('uses ARGREP when filter is present', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve(['count', '0'])),
      callBuffer: jest.fn(() => Promise.resolve([])),
    });
    const { wrapper } = mountViewer({ client });
    await flush();
    wrapper.vm.filterValue = 'foo';
    client.callBuffer.mockClear();
    wrapper.vm.listScan();
    await flush();

    expect(client.callBuffer).toHaveBeenCalledWith(
      'ARGREP',
      Buffer.from('key'),
      0,
      '+',
      'MATCH',
      'foo',
      'WITHVALUES',
      'LIMIT',
      200,
    );
  });

  it('updates scanStart when a full page is returned', async () => {
    const client = createClient({
      callBuffer: jest.fn(() => Promise.resolve([
        [Buffer.from('5'), Buffer.from('a')],
        [Buffer.from('6'), Buffer.from('b')],
      ])),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.pageSize = 2;

    wrapper.vm.listScan();
    await flush();

    expect(wrapper.vm.scanStart).toBe(7);
    expect(wrapper.vm.loadingIcon).toBe('');
    expect(wrapper.vm.loadMoreDisable).toBe(false);
  });

  it('solveList handles empty replies and parses index', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.solveList(null)).toEqual([]);
    expect(wrapper.vm.solveList([])).toEqual([]);
    expect(wrapper.vm.solveList([
      [Buffer.from('42'), Buffer.from('v')],
    ])).toEqual([{ index: 42, value: Buffer.from('v') }]);
  });

  it('reports initShow error when info request fails', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('ARINFO failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    await flush();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
    expect($message.error).toHaveBeenCalledWith('ARINFO failed');
  });

  it('reports listScan error', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve(['count', '1'])),
      callBuffer: jest.fn(() => Promise.reject(new Error('ARSCAN failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    await flush();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect($message.error).toHaveBeenCalledWith('ARSCAN failed');
  });

  it('showInfo refreshes info and opens dialog', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve(['count', '3'])),
    });
    const { wrapper, $message } = mountViewer({ client });
    await flush();
    wrapper.vm.showInfo();
    await flush();

    expect(wrapper.vm.infoVisible).toBe(true);
    expect(wrapper.vm.total).toBe(3);

    client.call.mockImplementationOnce(() => Promise.reject(new Error('info failed')));
    wrapper.vm.showInfo();
    await flush();
    expect($message.error).toHaveBeenCalledWith('info failed');
  });

  it('resetTable clears list and scan state', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.arrayData = [{ index: 0, value: Buffer.from('a') }];
    wrapper.vm.scanStart = 3;
    wrapper.vm.loadMoreDisable = true;

    wrapper.vm.resetTable();

    expect(wrapper.vm.arrayData).toEqual([]);
    expect(wrapper.vm.scanStart).toBe(0);
    expect(wrapper.vm.loadMoreDisable).toBe(false);
  });

  it('shows edit dialog title and clones row', () => {
    const { wrapper } = mountViewer();
    const row = { index: 1, value: Buffer.from('v') };
    wrapper.vm.showEditDialog(row);

    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.editLineItem).not.toBe(row);
    expect(wrapper.vm.editLineItem.value.equals(Buffer.from('v'))).toBe(true);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
  });

  it('editLine ignores empty and unchanged value', () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);
    wrapper.vm.editLine();
    expect(client.callBuffer).not.toHaveBeenCalled();

    const row = { index: 0, value: Buffer.from('same') };
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.editDialog = true;
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('same'));
    wrapper.vm.editLine();
    expect(wrapper.vm.editDialog).toBe(false);
    expect(client.callBuffer).not.toHaveBeenCalled();
  });

  it('editLine updates existing item', async () => {
    const client = createClient({
      callBuffer: jest.fn(() => Promise.resolve('OK')),
    });
    const { wrapper, $message } = mountViewer({ client });
    const oldValue = Buffer.from('old');
    const newValue = Buffer.from('new');
    const row = { index: 1, value: oldValue };
    wrapper.vm.arrayData = [row];
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.editLineItem = { index: '1' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => newValue);

    wrapper.vm.editLine();
    await flush();

    expect(client.callBuffer).toHaveBeenCalledWith(
      'ARSET', Buffer.from('key'), 1, newValue,
    );
    expect(wrapper.vm.arrayData[0]).toEqual({ index: 1, value: newValue });
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('editLine adds new item at ARLEN index', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue('2');
    client.callBuffer.mockReset();
    client.callBuffer.mockResolvedValue('OK');
    const value = Buffer.from('new');
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => value);

    wrapper.vm.editLine();
    await flush();

    expect(client.call).toHaveBeenCalledWith('ARLEN', Buffer.from('key'));
    expect(client.callBuffer).toHaveBeenCalledWith(
      'ARSET', Buffer.from('key'), 2, value,
    );
    expect(wrapper.vm.arrayData).toEqual([{ index: 2, value }]);
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine reports ARSET error', async () => {
    const client = createClient({
      callBuffer: jest.fn(() => Promise.reject(new Error('arset failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    const row = { index: 0, value: Buffer.from('old') };
    wrapper.vm.arrayData = [row];
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.editLineItem = { index: '0' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('new'));

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('arset failed');
  });

  it('deleteLine removes item after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue(1);
    const row = { index: 1, value: Buffer.from('v') };
    wrapper.vm.arrayData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.call).toHaveBeenCalledWith('ARDEL', Buffer.from('key'), 1);
    expect(wrapper.vm.arrayData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.delete_success',
      duration: 1000,
    });
  });

  it('deleteLine reports failed when ARDEL returns 0', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue(0);
    const row = { index: 1, value: Buffer.from('v') };
    wrapper.vm.arrayData = [row];

    wrapper.vm.deleteLine(row);
    await flush();

    expect(wrapper.vm.arrayData).toEqual([row]);
    expect($message.error).toHaveBeenCalledWith({
      message: 'message.delete_failed',
      duration: 1000,
    });
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    client.call.mockClear();
    wrapper.vm.deleteLine({ index: 0, value: Buffer.from('v') });
    await flush();

    expect(client.call).not.toHaveBeenCalled();
  });

  it('dumpCommand copies ARMSET command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.dumpCommand({ index: 2, value: Buffer.from('v') });

    expect($util.copyToClipboard).toHaveBeenCalledWith('ARMSET "key" 2 "v"');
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
