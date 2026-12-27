/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentVector from '@/components/contents/KeyContentVector.vue';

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
    ardmInfo: { redis_version: '8.4.0' },
    call: jest.fn(() => new Promise(() => {})),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = {
    success: jest.fn(),
    error: jest.fn(),
    warning: jest.fn(),
  };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentVector, {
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
      'el-input-number': true,
      'el-radio-group': true,
      'el-radio-button': true,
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

describe('KeyContentVector', () => {
  it('checks VRANGE support from redis version', () => {
    const { wrapper, client } = mountViewer();
    expect(wrapper.vm.vrangeSupport).toBe(true);

    client.ardmInfo.redis_version = '8.3.9';
    expect(wrapper.vm.vrangeSupport).toBe(false);
  });

  it('parses VINFO into infoDict, total and dim', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve([
        'size', '4', 'vector-dim', '3', 'quant-type', 'int8',
      ])),
    });
    const { wrapper } = mountViewer({ client });
    await flush();

    expect(client.call).toHaveBeenCalledWith('VINFO', Buffer.from('key'));
    expect(wrapper.vm.total).toBe(4);
    expect(wrapper.vm.dim).toBe(3);
    expect(wrapper.vm.infoDict).toEqual({
      size: '4',
      'vector-dim': '3',
      'quant-type': 'int8',
    });
  });

  it('loads first page with VRANGE on Redis >= 8.4', async () => {
    const client = createClient({
      call: jest.fn()
        .mockResolvedValueOnce(['size', '2', 'vector-dim', '2'])
        .mockResolvedValueOnce([Buffer.from('e1'), Buffer.from('e2')]),
    });
    const { wrapper } = mountViewer({ client });
    await flush();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'VRANGE', Buffer.from('key'), '-', '+', 200,
    );
    expect(wrapper.vm.vectorData).toEqual([
      { element: Buffer.from('e1') },
      { element: Buffer.from('e2') },
    ]);
    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('uses prefix range when filter is set', async () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.filterValue = 'foo';
    client.call.mockClear();
    client.call.mockResolvedValueOnce([]);

    wrapper.vm.listByVRange();
    await flush();

    const args = client.call.mock.calls[0];
    expect(args[0]).toBe('VRANGE');
    expect(args[1]).toEqual(Buffer.from('key'));
    expect(args[2]).toBe('[foo');
    expect(Buffer.isBuffer(args[3])).toBe(true);
    expect(args[3].equals(Buffer.concat([
      Buffer.from('[foo'), Buffer.from([0xff]),
    ]))).toBe(true);
    expect(args[4]).toBe(200);
  });

  it('sets next VRANGE start and supports loadMore', async () => {
    const { wrapper, client } = mountViewer();
    client.call.mockReset();
    client.call
      .mockResolvedValueOnce([Buffer.from('e1')])
      .mockResolvedValueOnce([]);
    wrapper.vm.pageSize = 1;

    wrapper.vm.listByVRange();
    await flush();
    expect(wrapper.vm.vrangeStart).toBe('(e1');
    expect(wrapper.vm.loadMoreDisable).toBe(false);

    wrapper.vm.loadMore();
    expect(wrapper.vm.loadingIcon).toBe('el-icon-loading');
    await flush();
    expect(client.call).toHaveBeenLastCalledWith(
      'VRANGE', Buffer.from('key'), '(e1', '+', 1,
    );
    expect(wrapper.vm.loadMoreDisable).toBe(true);
  });

  it('falls back to VRANDMEMBER on Redis < 8.4', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.ardmInfo.redis_version = '8.2.0';
    client.call.mockReset();
    client.call.mockResolvedValueOnce([Buffer.from('e1'), Buffer.from('e2')]);
    wrapper.vm.filterValue = 'foo';

    wrapper.vm.listByRandMember();
    await flush();

    expect(wrapper.vm.filterValue).toBe('');
    expect($message.warning).toHaveBeenCalledWith(
      'Init list by VRANDMEMBER when Redis < 8.4, search not supported!',
    );
    expect(client.call).toHaveBeenLastCalledWith(
      'VRANDMEMBER', Buffer.from('key'), 200,
    );
    expect(wrapper.vm.vectorData).toEqual([
      { element: Buffer.from('e1') },
      { element: Buffer.from('e2') },
    ]);
    expect(wrapper.vm.loadMoreDisable).toBe(true);
  });

  it('reports page loading error', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('vrange failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.listByVRange();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect($message.error).toHaveBeenCalledWith('vrange failed');
  });

  it('resolveList handles empty and maps elements', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.resolveList(null)).toEqual([]);
    expect(wrapper.vm.resolveList([])).toEqual([]);
    expect(wrapper.vm.resolveList([Buffer.from('e1')])).toEqual([
      { element: Buffer.from('e1') },
    ]);
  });

  it('loads element vector and attributes with fallbacks', async () => {
    const { wrapper, client } = mountViewer();
    client.call.mockReset();
    client.call
      .mockResolvedValueOnce([1, 2])
      .mockResolvedValueOnce('{"a":1}')
      .mockRejectedValueOnce(new Error('no emb'))
      .mockResolvedValueOnce(null);

    await expect(wrapper.vm.loadElementDetail('e1')).resolves.toEqual({
      vector: [1, 2],
      vectorText: '1, 2',
      attrs: '{"a":1}',
    });
    await expect(wrapper.vm.loadElementDetail('e2')).resolves.toEqual({
      vector: [],
      vectorText: '',
      attrs: '',
    });
  });

  it('parseVectorText handles valid and invalid input', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.parseVectorText('   ')).toBeNull();
    expect(wrapper.vm.parseVectorText('1, 2,3')).toEqual([1, 2, 3]);
    expect(wrapper.vm.parseVectorText('1, abc')).toBeNull();
    expect(wrapper.vm.parseVectorText('1, x')).toBeNull();
  });

  it('showEditDialog handles add and edit modes', async () => {
    const { wrapper, client } = mountViewer();
    client.call.mockReset();
    client.call
      .mockResolvedValueOnce([0.1, 0.2])
      .mockResolvedValueOnce('{"cat":"a"}');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.isEdit).toBe(false);
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
    expect(wrapper.vm.editLineItem).toEqual({
      element: '', vectorText: '', attrs: '',
    });

    wrapper.vm.showEditDialog({ element: 'e1' });
    await flush();
    expect(wrapper.vm.isEdit).toBe(true);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');
    expect(wrapper.vm.editLineItem.vectorText).toBe('0.1, 0.2');
    expect(wrapper.vm.editLineItem.attrs).toBe('{"cat":"a"}');
  });

  it('getQuantOption maps quant type', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.getQuantOption()).toBe('');

    wrapper.vm.infoDict = { 'quant-type': 'int8' };
    expect(wrapper.vm.getQuantOption()).toBe('Q8');
    wrapper.vm.infoDict = { 'quant-type': 'q8' };
    expect(wrapper.vm.getQuantOption()).toBe('Q8');
    wrapper.vm.infoDict = { 'quant-type': 'bin' };
    expect(wrapper.vm.getQuantOption()).toBe('BIN');
    wrapper.vm.infoDict = { 'quant-type': 'binary' };
    expect(wrapper.vm.getQuantOption()).toBe('BIN');
    wrapper.vm.infoDict = { 'quant-type': 'fp32' };
    expect(wrapper.vm.getQuantOption()).toBe('NOQUANT');
  });

  it('editLine validates element, vector, dim and attributes', () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockClear();
    wrapper.vm.dim = 2;
    wrapper.vm.beforeEditItem = {};

    wrapper.vm.editLineItem = { element: ' ', vectorText: '1,2', attrs: '' };
    wrapper.vm.editLine();
    expect($message.error).toHaveBeenLastCalledWith('Element is required');

    wrapper.vm.editLineItem = { element: 'e1', vectorText: 'abc', attrs: '' };
    wrapper.vm.editLine();
    expect($message.error).toHaveBeenLastCalledWith('Vector is required');

    wrapper.vm.editLineItem = { element: 'e1', vectorText: '1,2,3', attrs: '' };
    wrapper.vm.editLine();
    expect($message.error).toHaveBeenLastCalledWith('Vector dimension must be 2');

    wrapper.vm.editLineItem = { element: 'e1', vectorText: '1,2', attrs: 'bad' };
    wrapper.vm.editLine();
    expect($message.error).toHaveBeenLastCalledWith('Attributes must be valid JSON');

    expect(client.call).not.toHaveBeenCalled();
  });

  it('editLine adds new element with quant option and attributes', async () => {
    const client = createClient({ call: jest.fn(() => Promise.resolve(1)) });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.infoDict = { 'quant-type': 'int8' };
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = {
      element: ' e1 ',
      vectorText: '1, 2',
      attrs: '{"a":1}',
    };

    wrapper.vm.editLine();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'VADD',
      Buffer.from('key'),
      'VALUES',
      2,
      1,
      2,
      'e1',
      'Q8',
      'SETATTR',
      '{"a":1}',
    );
    expect(wrapper.vm.vectorData).toEqual([{ element: 'e1' }]);
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine updates existing element without changing total', async () => {
    const client = createClient({ call: jest.fn(() => Promise.resolve(1)) });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = { element: 'e1' };
    wrapper.vm.editLineItem = {
      element: 'e1',
      vectorText: '1,2',
      attrs: '',
    };

    wrapper.vm.editLine();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'VADD',
      Buffer.from('key'),
      'VALUES',
      2,
      1,
      2,
      'e1',
    );
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('editLine reports VADD error', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('vadd failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { element: 'e1', vectorText: '1', attrs: '' };

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('vadd failed');
  });

  it('deleteLine removes element after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue(1);
    const row = { element: 'e1' };
    wrapper.vm.vectorData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'VREM', Buffer.from('key'), 'e1',
    );
    expect(wrapper.vm.vectorData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.delete_success',
      duration: 1000,
    });
  });

  it('deleteLine reports failed and handles confirm rejection', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call.mockResolvedValue(0);
    const row = { element: 'e1' };
    wrapper.vm.vectorData = [row];

    wrapper.vm.deleteLine(row);
    await flush();
    expect(wrapper.vm.vectorData).toEqual([row]);
    expect($message.error).toHaveBeenCalledWith({
      message: 'message.delete_failed',
      duration: 1000,
    });

    const $confirm = jest.fn(() => Promise.reject());
    const second = mountViewer({ $confirm });
    second.client.call.mockClear();
    second.wrapper.vm.deleteLine(row);
    await flush();
    expect(second.client.call).not.toHaveBeenCalled();
  });

  it('buildDumpCommand builds VADD command with quant and attributes', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.dim = 3;
    wrapper.vm.infoDict = { 'quant-type': 'bin' };

    const command = wrapper.vm.buildDumpCommand(
      { element: 'e1' },
      { vector: [1, 2, 3], attrs: '{"a":1}' },
    );

    expect(command).toBe(
      'VADD "key" VALUES 3 1 2 3 "e1" BIN SETATTR "{\\"a\\":1}"',
    );
  });

  it('dumpCommand copies commands for all elements', async () => {
    const { wrapper, client, $util, $message } = mountViewer();
    client.call.mockReset();
    client.call
      .mockResolvedValueOnce([1, 2])
      .mockResolvedValueOnce('')
      .mockResolvedValueOnce([3, 4])
      .mockResolvedValueOnce('');
    wrapper.vm.dim = 2;
    wrapper.vm.vectorData = [{ element: 'e1' }, { element: 'e2' }];

    wrapper.vm.dumpCommand();
    await flush();

    expect($util.copyToClipboard).toHaveBeenCalledWith(
      'VADD "key" VALUES 2 1 2 "e1"\nVADD "key" VALUES 2 3 4 "e2"',
    );
    expect($message.success).toHaveBeenCalled();

    $util.copyToClipboard.mockClear();
    wrapper.vm.vectorData = [];
    wrapper.vm.dumpCommand();
    expect($util.copyToClipboard).not.toHaveBeenCalled();
  });

  it('openSimDialog resets state and prefills element', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.simResults = [{ element: 'old' }];

    wrapper.vm.openSimDialog({ element: 'e1' });
    expect(wrapper.vm.simVisible).toBe(true);
    expect(wrapper.vm.simMode).toBe('ele');
    expect(wrapper.vm.simElement).toBe('e1');
    expect(wrapper.vm.simResults).toEqual([]);

    wrapper.vm.simMode = 'values';
    wrapper.vm.openSimDialog();
    expect(wrapper.vm.simMode).toBe('values');
  });

  it('runSimilarity validates mode input', () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockClear();
    wrapper.vm.simMode = 'ele';
    wrapper.vm.simElement = ' ';
    wrapper.vm.runSimilarity();
    expect($message.error).toHaveBeenLastCalledWith('Element is required');

    wrapper.vm.simMode = 'values';
    wrapper.vm.simVectorText = 'bad';
    wrapper.vm.runSimilarity();
    expect($message.error).toHaveBeenLastCalledWith(
      'Something wrong with your vector',
    );

    wrapper.vm.dim = 2;
    wrapper.vm.simVectorText = '1';
    wrapper.vm.runSimilarity();
    expect($message.error).toHaveBeenLastCalledWith(
      'Vector dimension must be 2',
    );
    expect(client.call).not.toHaveBeenCalled();
  });

  it('runSimilarity searches by element and parses results', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve([
        'e1', '0.9', '{"a":1}',
        'e2', '0.8', null,
      ])),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.simMode = 'ele';
    wrapper.vm.simElement = 'e1';
    wrapper.vm.simCount = 5;

    wrapper.vm.runSimilarity();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'VSIM',
      Buffer.from('key'),
      'ELE',
      'e1',
      'WITHSCORES',
      'WITHATTRIBS',
      'COUNT',
      5,
    );
    expect(wrapper.vm.simResults).toEqual([
      { element: 'e1', score: '0.9', attrs: '{"a":1}' },
      { element: 'e2', score: '0.8', attrs: '' },
    ]);
    expect(wrapper.vm.simLoading).toBe(false);
    expect($message.error).not.toHaveBeenCalled();
  });

  it('runSimilarity searches by vector and reports error', async () => {
    const { wrapper, client, $message } = mountViewer();
    client.call.mockReset();
    client.call
      .mockResolvedValueOnce(['e1', '1', ''])
      .mockRejectedValueOnce(new Error('vsim failed'));
    wrapper.vm.simMode = 'values';
    wrapper.vm.simVectorText = '1, 2';
    wrapper.vm.simCount = 3;

    wrapper.vm.runSimilarity();
    await flush();
    expect(client.call).toHaveBeenCalledWith(
      'VSIM',
      Buffer.from('key'),
      'VALUES',
      2,
      1,
      2,
      'WITHSCORES',
      'WITHATTRIBS',
      'COUNT',
      3,
    );
    expect(wrapper.vm.simResults).toEqual([
      { element: 'e1', score: '1', attrs: '' },
    ]);

    wrapper.vm.runSimilarity();
    await flush();
    expect($message.error).toHaveBeenCalledWith('vsim failed');
    expect(wrapper.vm.simLoading).toBe(false);
  });

  it('parseSimReply handles empty reply', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.parseSimReply(null)).toEqual([]);
    expect(wrapper.vm.parseSimReply([])).toEqual([]);
  });

  it('reports initShow and showInfo errors', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.reject(new Error('vinfo failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    await flush();
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
    expect($message.error).toHaveBeenCalledWith('vinfo failed');
  });

  it('showInfo opens dialog after loading info', async () => {
    const client = createClient({
      call: jest.fn(() => Promise.resolve(['size', '1'])),
    });
    const { wrapper } = mountViewer({ client });
    await flush();

    wrapper.vm.showInfo();
    await flush();

    expect(wrapper.vm.infoVisible).toBe(true);
    expect(wrapper.vm.total).toBe(1);
  });
});
