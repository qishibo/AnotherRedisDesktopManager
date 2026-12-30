/**
 * @jest-environment jsdom
 */
import { EventEmitter } from 'events';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentZset from '@/components/contents/KeyContentZset.vue';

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
    zrevrangeBuffer: jest.fn(() => new Promise(() => {})),
    zrangeBuffer: jest.fn(() => new Promise(() => {})),
    zscanBufferStream: jest.fn(() => stream),
    zcard: jest.fn(() => new Promise(() => {})),
    zadd: jest.fn(() => Promise.resolve(1)),
    zrem: jest.fn(() => Promise.resolve(1)),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $confirm = options.$confirm || jest.fn(() => Promise.resolve());
  const wrapper = shallowMount(KeyContentZset, {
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
      'el-radio-group': true,
      'el-radio-button': true,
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

describe('KeyContentZset', () => {
  it('loads ordered range DESC by default on mount', () => {
    const client = createClient();
    mountViewer({ client });

    expect(client.zrevrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), 0, 199, 'WITHSCORES',
    ]);
    expect(client.zrangeBuffer).not.toHaveBeenCalled();
    expect(client.zcard).toHaveBeenCalledWith(Buffer.from('key'));
  });

  it('uses zrangeBuffer when sortType is ASC and parses scores', async () => {
    const client = createClient({
      zrangeBuffer: jest.fn(() => Promise.resolve([
        Buffer.from('m1'), '10',
        Buffer.from('m2'), '2.5',
      ])),
      zcard: jest.fn(() => Promise.resolve(2)),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.sortType = 'ASC';

    wrapper.vm.initShow();
    await flush();

    expect(client.zrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), 0, 199, 'WITHSCORES',
    ]);
    expect(wrapper.vm.zsetData).toEqual([
      { score: 10, member: Buffer.from('m1') },
      { score: 2.5, member: Buffer.from('m2') },
    ]);
    expect(wrapper.vm.total).toBe(2);
    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect(wrapper.vm.loadingIcon).toBe('');
  });

  it('loads next page and concatenates data when resetTable is false', async () => {
    const client = createClient({
      zrevrangeBuffer: jest.fn(() => Promise.resolve([
        Buffer.from('m1'), '1',
      ])),
    });
    const { wrapper } = mountViewer({ client });
    wrapper.vm.pageSize = 1;
    wrapper.vm.zsetData = [{ score: 9, member: Buffer.from('old') }];
    wrapper.vm.pageIndex = 1;
    client.zrevrangeBuffer.mockClear();

    wrapper.vm.getListRange(false);
    await flush();

    expect(client.zrevrangeBuffer).toHaveBeenCalledWith([
      Buffer.from('key'), 1, 1, 'WITHSCORES',
    ]);
    expect(wrapper.vm.zsetData).toHaveLength(2);
    expect(wrapper.vm.loadMoreDisable).toBe(false);
  });

  it('reports range loading error', async () => {
    const client = createClient({
      zrevrangeBuffer: jest.fn(() => Promise.reject(new Error('range failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.getListRange(true);
    await flush();

    expect(wrapper.vm.loadMoreDisable).toBe(true);
    expect($message.error).toHaveBeenCalledWith('range failed');
  });

  it('switches to scan mode with filter, parses stream and handles events', async () => {
    const client = createClient();
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.filterValue = 'foo';
    wrapper.vm.resetTable();

    wrapper.vm.initShow();
    const stream = client.zscanBufferStream.mock.results[0].value;

    expect(wrapper.vm.getScanMatch()).toBe('*foo*');
    expect(client.zscanBufferStream).toHaveBeenCalledWith(
      Buffer.from('key'),
      { match: '*foo*', count: 2000 },
    );

    wrapper.vm.pageSize = 1;
    stream.emit('data', [Buffer.from('m1'), '3']);
    expect(wrapper.vm.zsetData).toEqual([{ score: 3, member: Buffer.from('m1') }]);
    expect(stream.pause).toHaveBeenCalled();

    stream.emit('end');
    expect(wrapper.vm.loadMoreDisable).toBe(true);

    stream.emit('error', new Error('zscan failed'));
    expect($message.error).toHaveBeenCalledWith('zscan failed');
  });

  it('solveList handles null and empty replies', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.solveList(null)).toEqual([]);
    expect(wrapper.vm.solveList([])).toEqual([]);
    expect(wrapper.vm.solveList([Buffer.from('m'), '1.5'])).toEqual([
      { score: 1.5, member: Buffer.from('m') },
    ]);
  });

  it('resetTable clears data, page index and resumes state', () => {
    const { wrapper } = mountViewer();
    wrapper.vm.zsetData = [{ member: Buffer.from('m') }];
    wrapper.vm.pageIndex = 2;
    wrapper.vm.loadMoreDisable = true;

    wrapper.vm.resetTable();

    expect(wrapper.vm.zsetData).toEqual([]);
    expect(wrapper.vm.pageIndex).toBe(0);
    expect(wrapper.vm.loadMoreDisable).toBe(false);
  });

  it('shows edit dialog title and clones row', () => {
    const { wrapper } = mountViewer();
    const row = { member: Buffer.from('m'), score: 1 };
    wrapper.vm.showEditDialog(row);

    expect(wrapper.vm.editDialog).toBe(true);
    expect(wrapper.vm.editLineItem).not.toBe(row);
    expect(wrapper.vm.editLineItem.member.equals(Buffer.from('m'))).toBe(true);
    expect(wrapper.vm.dialogTitle).toBe('message.edit_line');

    wrapper.vm.showEditDialog({});
    expect(wrapper.vm.dialogTitle).toBe('message.add_new_line');
  });

  it('editLine ignores invalid score or empty member', () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { score: 'abc' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('m'));
    wrapper.vm.editLine();
    expect(client.zadd).not.toHaveBeenCalled();

    wrapper.vm.editLineItem = { score: '1' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);
    wrapper.vm.editLine();
    expect(client.zadd).not.toHaveBeenCalled();
  });

  it('editLine adds new member', async () => {
    const { wrapper, client, $message } = mountViewer();
    const member = Buffer.from('m');
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { score: '1.5' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => member);

    wrapper.vm.editLine();
    await flush();

    expect(client.zadd).toHaveBeenCalledWith(
      Buffer.from('key'), '1.5', member,
    );
    expect(wrapper.vm.zsetData).toEqual([{ score: '1.5', member }]);
    expect(wrapper.vm.total).toBe(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.add_success',
      duration: 1000,
    });
  });

  it('editLine updates existing member and removes old member when changed', async () => {
    const client = createClient({ zadd: jest.fn(() => Promise.resolve(0)) });
    const { wrapper, $message } = mountViewer({ client });
    const oldRow = { member: Buffer.from('old'), score: 1 };
    const newMember = Buffer.from('new');
    wrapper.vm.zsetData = [oldRow];
    wrapper.vm.beforeEditItem = oldRow;
    wrapper.vm.editLineItem = { score: '2' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => newMember);

    wrapper.vm.editLine();
    await flush();

    expect(client.zadd).toHaveBeenCalledWith(Buffer.from('key'), '2', newMember);
    expect(client.zrem).toHaveBeenCalledWith(Buffer.from('key'), oldRow.member);
    expect(wrapper.vm.zsetData[0]).toEqual({ score: '2', member: newMember });
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('editLine does not remove old member when member is unchanged', async () => {
    const client = createClient({ zadd: jest.fn(() => Promise.resolve(0)) });
    const { wrapper } = mountViewer({ client });
    const member = Buffer.from('same');
    const oldRow = { member, score: 1 };
    wrapper.vm.zsetData = [oldRow];
    wrapper.vm.beforeEditItem = oldRow;
    wrapper.vm.editLineItem = { score: '5' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => member);

    wrapper.vm.editLine();
    await flush();

    expect(client.zrem).not.toHaveBeenCalled();
    expect(wrapper.vm.zsetData[0].score).toBe('5');
  });

  it('editLine reports zadd error', async () => {
    const client = createClient({
      zadd: jest.fn(() => Promise.reject(new Error('zadd failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.beforeEditItem = {};
    wrapper.vm.editLineItem = { score: '1' };
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('m'));

    wrapper.vm.editLine();
    await flush();

    expect($message.error).toHaveBeenCalledWith('zadd failed');
  });

  it('deleteLine removes member after confirm', async () => {
    const { wrapper, client, $message } = mountViewer();
    const row = { member: Buffer.from('m'), score: 1 };
    wrapper.vm.zsetData = [row];
    wrapper.vm.total = 1;

    wrapper.vm.deleteLine(row);
    await flush();

    expect(client.zrem).toHaveBeenCalledWith(Buffer.from('key'), row.member);
    expect(wrapper.vm.zsetData).toEqual([]);
    expect(wrapper.vm.total).toBe(0);
    expect($message.success).toHaveBeenCalled();
  });

  it('deleteLine does nothing when confirm rejected', async () => {
    const $confirm = jest.fn(() => Promise.reject());
    const { wrapper, client } = mountViewer({ $confirm });
    wrapper.vm.deleteLine({ member: Buffer.from('m') });
    await flush();

    expect(client.zrem).not.toHaveBeenCalled();
  });

  it('dumpCommand copies ZADD command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.dumpCommand({
      score: 1.5,
      member: Buffer.from('m'),
    });

    expect($util.copyToClipboard).toHaveBeenCalledWith('ZADD "key" 1.5 "m"');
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
