/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentTimeSeries from '@/components/contents/KeyContentTimeSeries.vue';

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
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentTimeSeries, {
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

describe('KeyContentTimeSeries', () => {
  it('parses TS.INFO reply and formats nested arrays', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve([
        'totalSamples', '3',
        'labels', [['device_id', '32']],
        'rules', [['series_1h_max', '3600000', 'MAX', '0']],
        'chunkCount', 2,
      ])),
    });
    const { wrapper } = mountViewer({ client });
    await flush();

    expect(client.call).toHaveBeenCalledWith('TS.INFO', Buffer.from('key'));
    expect(wrapper.vm.total).toBe(3);
    expect(wrapper.vm.infoDict).toEqual({
      totalSamples: '3',
      labels: 'device_id=32',
      rules: 'series_1h_max,3600000,MAX,0',
      chunkCount: '2',
    });
  });

  it('loads samples with TS.REVRANGE after info', async () => {
    const client = createClient({
      call: jest.fn()
        .mockResolvedValueOnce(['totalSamples', '1'])
        .mockResolvedValueOnce([
          ['1700000000000', '1.5'],
        ]),
    });
    const { wrapper } = mountViewer({ client });
    await flush();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'TS.REVRANGE',
      Buffer.from('key'),
      '-',
      '+',
      'FILTER_BY_VALUE',
      '-inf',
      '+inf',
      'COUNT',
      200,
    );
    expect(wrapper.vm.tsData).toEqual([
      { timestamp: 1700000000000, value: '1.5' },
    ]);
    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('builds TS.REVRANGE args with filters', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.minTs = '100';
    wrapper.vm.maxTs = '200';
    wrapper.vm.minValue = '1';
    wrapper.vm.maxValue = '5';
    wrapper.vm.pageSize = 10;

    expect(wrapper.vm.buildRevrangeArgs('+')).toEqual([
      'TS.REVRANGE',
      Buffer.from('key'),
      '100',
      '+',
      'FILTER_BY_VALUE',
      '1',
      '5',
      'COUNT',
      10,
    ]);

    wrapper.vm.minTs = ' ';
    wrapper.vm.maxTs = ' ';
    wrapper.vm.minValue = '';
    wrapper.vm.maxValue = '';
    expect(wrapper.vm.buildRevrangeArgs('300')).toEqual([
      'TS.REVRANGE',
      Buffer.from('key'),
      '-',
      '300',
      'FILTER_BY_VALUE',
      '-inf',
      '+inf',
      'COUNT',
      10,
    ]);
  });

  it('loadMore uses last timestamp minus one as max', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve([['200', '2']])),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.pageSize = 1;
    wrapper.vm.tsData = [{ timestamp: 300, value: '3' }];
    wrapper.vm.lastTs = 300;

    wrapper.vm.loadMore();
    await flush();

    expect(wrapper.vm.loadingIcon).toBe('');
    expect(client.call).toHaveBeenCalledWith(
      'TS.REVRANGE',
      Buffer.from('key'),
      '-',
      299,
      'FILTER_BY_VALUE',
      '-inf',
      '+inf',
      'COUNT',
      1,
    );
    expect(wrapper.vm.lastTs).toBe(200);
  });

  it('reports listScan and initShow errors', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('ts failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    await flush();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
    expect($message.error).toHaveBeenCalledWith('ts failed');

    wrapper.vm.initShow();
    await flush();
    await flush();
    expect(wrapper.vm.loadMoreDisable).toBe(true);
  });

  it('listScan reports error', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('range failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.listScan();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect($message.error).toHaveBeenCalledWith('range failed');
  });

  it('solveList, resetTable and formatTime work', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.solveList(null)).toEqual([]);
    expect(wrapper.vm.solveList([['10', 2]])).toEqual([
      { timestamp: 10, value: 2 },
    ]);
    expect(wrapper.vm.formatTime('')).toBe('');
    expect(wrapper.vm.formatTime('0')).toBe('0');
    expect(wrapper.vm.formatTime('1700000000000')).toBe(
      new Date(1700000000000).toLocaleString(),
    );

    wrapper.vm.tsData = [{ timestamp: 1 }];
    wrapper.vm.lastTs = 1;
    wrapper.vm.loadMoreDisable = true;
    wrapper.vm.resetTable();
    expect(wrapper.vm.tsData).toEqual([]);
    expect(wrapper.vm.lastTs).toBeNull();
    expect(wrapper.vm.loadMoreDisable).toBe(false);
  });

  it('showEditDialog sets defaults and edit title', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.showEditDialog({ timestamp: 100, value: '1' });

    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.isEdit).toBe(true);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');
    expect(wrapper.vm.editLineItem).toMatchObject({ timestamp: 100, value: '1' });

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.isEdit).toBe(false);
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
    expect(wrapper.vm.editLineItem).toEqual({ timestamp: '*', value: '0' });
  });

  it('editLine validates empty timestamp or value', () => {
    const { wrapper, client } = mountViewer();
    client.call.mockClear();
    wrapper.vm.editLineItem = { timestamp: ' ', value: '1' };
    wrapper.vm.editLine();
    expect(client.call).not.toHaveBeenCalled();

    wrapper.vm.editLineItem = { timestamp: '100', value: '' };
    wrapper.vm.editLine();
    expect(client.call).not.toHaveBeenCalled();
  });

  it('editLine closes dialog when value unchanged', () => {
    const { wrapper, client } = mountViewer();
    client.call.mockClear();
    wrapper.vm.beforeEditItem = { timestamp: 100, value: '1' };
    wrapper.vm.editLineItem = { timestamp: '100', value: '1' };
    wrapper.vm.editDialog = true;

    wrapper.vm.editLine();

    expect(wrapper.vm.editDialog).toBe(false);
    expect(client.call).not.toHaveBeenCalled();
  });

  it('editLine edits existing sample with ON_DUPLICATE LAST', async () => {
    const client = createClient({ call: jest.fn(() => Promise.resolve()) });
    const { wrapper, $message } = mountViewer({ client });
    const row = { timestamp: 100, value: '1' };
    wrapper.vm.tsData = [row];
    wrapper.vm.beforeEditItem = row;
    wrapper.vm.editLineItem = { timestamp: '100', value: '2' };

    wrapper.vm.editLine();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'TS.ADD', Buffer.from('key'), '100', '2', 'ON_DUPLICATE', 'LAST',
    );
    expect(wrapper.vm.tsData[0]).toEqual({ timestamp: 100, value: '2' });
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('editLine adds new sample', async () => {
    const client = createClient({ call: jest.fn(() => Promise.resolve('500')) });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { timestamp: '500', value: '2.5' };

    wrapper.vm.editLine();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'TS.ADD', Buffer.from('key'), '500', '2.5',
    );
    expect(wrapper.vm.tsData[0]).toEqual({ timestamp: 500, value: '2.5' });
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine reports TS.ADD error', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('ts add failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { timestamp: '*', value: '1' };

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('ts add failed');
  });

  it('deleteLine removes sample after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue(1);
    const row = { timestamp: 100, value: '1' };
    wrapper.vm.tsData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'TS.DEL', Buffer.from('key'), 100, 100,
    );
    expect(wrapper.vm.tsData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.delete_success',
      duration: 1000,
    });
  });

  it('deleteLine reports delete failed when TS.DEL returns 0', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue(0);
    const row = { timestamp: 100, value: '1' };
    wrapper.vm.tsData = [row];

    wrapper.vm.deleteLine(row);
    await flush();

    expect(wrapper.vm.tsData).toEqual([row]);
    expect($message.error).toHaveBeenCalledWith({
      message: 'message.delete_failed',
      duration: 1000,
    });
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    client.call.mockClear();
    wrapper.vm.deleteLine({ timestamp: 100 });
    await flush();

    expect(client.call).not.toHaveBeenCalled();
  });

  it('showInfo opens dialog and reports info error', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call
      .mockResolvedValueOnce(['totalSamples', '2'])
      .mockRejectedValueOnce(new Error('info failed'));

    wrapper.vm.showInfo();
    await flush();
    expect(wrapper.vm.infoVisible).toBe(true);
    expect(wrapper.vm.total).toBe(2);

    wrapper.vm.showInfo();
    await flush();
    expect($message.error).toHaveBeenCalledWith('info failed');
  });

  it('dumpCommand copies TS.ADD commands', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.tsData = [
      { timestamp: 1, value: 2 },
      { timestamp: 3, value: 4 },
    ];
    wrapper.vm.dumpCommand();

    expect($util.copyToClipboard).toHaveBeenCalledWith(
      'TS.ADD "key" 1 2\nTS.ADD "key" 3 4',
    );
    expect($message.success).toHaveBeenCalled();
  });

  it('loadMore sets loading icon before scanning', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.loadMore();

    expect(wrapper.vm.loadingIcon).toBe('el-icon-loading');
  });
});
