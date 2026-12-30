/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentStream from '@/components/contents/KeyContentStream.vue';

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

function createClient(overrides = {}) {
  return {
    xrevrangeBuffer: jest.fn(() => new Promise(() => {})),
    xlen: jest.fn(() => new Promise(() => {})),
    xadd: jest.fn(() => Promise.resolve('3-0')),
    xdel: jest.fn(() => Promise.resolve(1)),
    call: jest.fn(() => Promise.resolve([])),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentStream, {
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

describe('KeyContentStream', () => {
  it('loads stream entries and total on mount', async () => {
    const client = createClient({
      xrevrangeBuffer: jest.fn(() => Promise.resolve([
        [Buffer.from('1-0'), [Buffer.from('field'), Buffer.from('value')]],
      ])),
      xlen: jest.fn(() => Promise.resolve(1)),
    });
    const { wrapper } = mountViewer({ client });
    await flush();
    await flush();

    expect(client.xrevrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), '+', '-', 'COUNT', 200,
    ]);
    expect(client.xlen).toHaveBeenCalledWith(Buffer.from('key'));
    expect(wrapper.vm.total).toBe(1);
    expect(wrapper.vm.lineData).toEqual([
      {
        id: Buffer.from('1-0'),
        content: { field: 'value' },
        contentString: '{"field":"value"}',
      },
    ]);
    expect(wrapper.vm.lastId.equals(Buffer.from('1-0'))).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('skips repeated last id from previous page', async () => {
    const client = createClient({
      xrevrangeBuffer: jest.fn(() => Promise.resolve([
        [Buffer.from('2-0'), [Buffer.from('a'), Buffer.from('1')]],
        [Buffer.from('1-0'), [Buffer.from('b'), Buffer.from('2')]],
      ])),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.lastId = Buffer.from('2-0');

    wrapper.vm.listScan();
    await flush();

    expect(client.xrevrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), Buffer.from('2-0'), '-', 'COUNT', 200,
    ]);
    expect(wrapper.vm.lineData).toHaveLength(1);
    expect(wrapper.vm.lineData[0].id.toString()).toBe('1-0');
  });

  it('filters stream values and uses search count', async () => {
    const client = createClient({
      xrevrangeBuffer: jest.fn(() => Promise.resolve([
        [Buffer.from('2-0'), [Buffer.from('name'), Buffer.from('needle')]],
        [Buffer.from('1-0'), [Buffer.from('name'), Buffer.from('other')]],
      ])),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.filterValue = 'needle';

    wrapper.vm.listScan();
    await flush();

    expect(client.xrevrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), '+', '-', 'COUNT', 2000,
    ]);
    expect(wrapper.vm.lineData).toHaveLength(1);
    expect(wrapper.vm.lineData[0].contentString).toBe('{"name":"needle"}');
  });

  it('handles empty reply and request error', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.xrevrangeBuffer.mockReset();
    client.xrevrangeBuffer
      .mockResolvedValueOnce([])
      .mockRejectedValueOnce(new Error('xrange failed'));

    wrapper.vm.listScan();
    await flush();
    expect(wrapper.vm.loadingIcon).toBe('');

    wrapper.vm.loadingIcon = 'el-icon-loading';
    wrapper.vm.listScan();
    await flush();
    expect(wrapper.vm.loadingIcon).toBe('');
    expect($message.error).toHaveBeenCalledWith('xrange failed');
  });

  it('continues scanning when a full page has no usable rows', async () => {
    const client = createClient({
      xrevrangeBuffer: jest.fn()
        .mockResolvedValueOnce([
          [Buffer.from('2-0'), [Buffer.from('a'), Buffer.from('1')]],
          [Buffer.from('2-0'), [Buffer.from('b'), Buffer.from('2')]],
        ])
        .mockResolvedValueOnce([]),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.lastId = Buffer.from('2-0');
    wrapper.vm.pageSize = 2;

    wrapper.vm.listScan();
    await flush();
    await flush();

    expect(client.xrevrangeBuffer).toHaveBeenCalledTimes(2);
    expect(wrapper.vm.lineData).toEqual([]);
  });

  it('formats id timestamp and falls back to raw id', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.formatIdTime('0')).toBe('0');
    expect(wrapper.vm.formatIdTime('abc')).toBe('abc');
    expect(wrapper.vm.formatIdTime('1700000000000-0')).toBe(
      new Date(1700000000000).toLocaleString(),
    );
  });

  it('opens edit dialog with detail or add title', () => {
    const { wrapper } = mountViewer();
    const row = { id: Buffer.from('1-0'), contentString: '{"a":1}' };
    wrapper.vm.showEditDialog(row);

    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.editLineItem).not.toBe(row);
    expect(wrapper.vm.dialogTitle).toBe('message.detail');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
  });

  it('editLine validates id, value and JSON', async () => {
    const { wrapper, client, $message } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => '{"a":1}');

    wrapper.vm.editLineItem = {};
    wrapper.vm.editLine();
    expect(client.xadd).not.toHaveBeenCalled();

    wrapper.vm.editLineItem = { id: Buffer.from('*') };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);
    wrapper.vm.editLine();
    expect(client.xadd).not.toHaveBeenCalled();

    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => 'not json');
    wrapper.vm.editLine();
    expect(client.xadd).not.toHaveBeenCalled();
    expect($message.error).toHaveBeenCalledWith('message.json_format_failed');
  });

  it('editLine adds stream entry with XADD', async () => {
    const { wrapper, client, $message } = mountViewer();
    wrapper.vm.editLineItem = { id: Buffer.from('*') };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => '{"a":"b"}');

    wrapper.vm.editLine();
    await flush();

    expect(client.xadd).toHaveBeenCalledWith(
      Buffer.from('key'),
      Buffer.from('*'),
      ['a', 'b'],
    );
    expect(wrapper.vm.lineData[0]).toEqual({
      id: '3-0',
      content: { a: 'b' },
      contentString: '{"a":"b"}',
    });
    expect(wrapper.vm.total).toBe(1);
    expect(wrapper.vm.editDialog).toBe(false);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine reports XADD error', async () => {
    const client = createClient({
      xadd: jest.fn(() => Promise.reject(new Error('xadd failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.editLineItem = { id: Buffer.from('*') };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => '{"a":1}');

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('xadd failed');
  });

  it('deleteLine removes entry after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    const row = { id: Buffer.from('1-0'), contentString: '{"a":1}' };
    wrapper.vm.lineData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.xdel).toHaveBeenCalledWith(Buffer.from('key'), row.id);
    expect(wrapper.vm.lineData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalled();
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    wrapper.vm.deleteLine({ id: Buffer.from('1-0') });
    await flush();

    expect(client.xdel).not.toHaveBeenCalled();
  });

  it('loads groups and consumers info', async () => {
    const client = createClient({
      call: jest.fn()
        .mockResolvedValueOnce([
          ['name', 'g1', 'consumers', '2', 'pending', '0'],
        ])
        .mockResolvedValueOnce([
          ['name', 'c1', 'pending', '1', 'idle', '10'],
        ]),
    });
    const { wrapper } = mountViewer({ client });

    wrapper.vm.initGroups();
    await flush();
    expect(wrapper.vm.groupsVisible).toBe(true);
    expect(wrapper.vm.groups).toEqual([
      { name: 'g1', consumers: '2', pending: '0' },
    ]);
    expect(client.call).toHaveBeenCalledWith(
      'XINFO', 'GROUPS', Buffer.from('key'),
    );

    const row = { name: 'g1' };
    wrapper.vm.initCousumers(row, []);
    expect(client.call).toHaveBeenCalledTimes(1);

    wrapper.vm.initCousumers(row, [row]);
    await flush();
    expect(client.call).toHaveBeenLastCalledWith(
      'XINFO', 'CONSUMERS', Buffer.from('key'), 'g1',
    );
    expect(wrapper.vm.consumersDict.g1).toEqual([
      { name: 'c1', pending: '1', idle: '10' },
    ]);
  });

  it('toggleGroupRow expands row in groups table', () => {
    const { wrapper } = mountViewer();
    const toggleRowExpansion = jest.fn();
    wrapper.vm.$refs.groupsTable.toggleRowExpansion = toggleRowExpansion;
    const row = { name: 'g1' };

    wrapper.vm.toggleGroupRow(row);

    expect(toggleRowExpansion).toHaveBeenCalledWith(row);
  });

  it('formatInfo converts flat field arrays into objects', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.formatInfo([
      ['a', 1, 'b', 2],
      ['c', 3],
    ])).toEqual([{ a: 1, b: 2 }, { c: 3 }]);
  });

  it('dumpCommand copies XADD commands in ascending order', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.lineData = [
      { id: '1-0', content: { a: 'b' } },
      { id: '2-0', content: { c: 'd' } },
    ];
    wrapper.vm.dumpCommand();

    expect($util.copyToClipboard).toHaveBeenCalledWith(
      'XADD "key" 2-0  "c" "d"\nXADD "key" 1-0  "a" "b"',
    );
    expect($message.success).toHaveBeenCalled();
  });

  it('openDialog auto formats viewer and destroy cancels scanning', async () => {
    const { wrapper } = mountViewer();
    const autoFormat = jest.fn();
    wrapper.vm.$refs.formatViewer.autoFormat = autoFormat;

    wrapper.vm.openDialog();
    await wrapper.vm.$nextTick();
    expect(autoFormat).toHaveBeenCalled();

    wrapper.destroy();
    expect(wrapper.vm.cancelScanning).toBe(true);
  });
});
