/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentString from '@/components/contents/KeyContentString.vue';

jest.mock('@/components/FormatViewer', () => ({
  name: 'FormatViewer',
  template: '<div />',
}));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function createClient(overrides = {}) {
  return {
    getBuffer: jest.fn(() => Promise.resolve(Buffer.from('value'))),
    set: jest.fn(() => Promise.resolve('OK')),
    expire: jest.fn(() => Promise.resolve(1)),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $shortcut = { bind: jest.fn() };
  const wrapper = shallowMount(KeyContentString, {
    propsData: {
      client,
      redisKey: Buffer.from('key'),
      hotKeyScope: 'key',
      ...(options.props || {}),
    },
    stubs: {
      'el-form': true,
      'el-form-item': true,
      'el-button': true,
    },
    mocks: {
      $util,
      $message,
      $shortcut,
      $t: key => key,
    },
  });

  wrapper.vm.$parent = {
    $parent: { $refs: { keyHeader: { keyTTL: '-1' } } },
  };

  return { wrapper, client, $message, $util, $shortcut };
}

function attachParentTTL(wrapper, ttl) {
  wrapper.vm.$parent = {
    $parent: { $refs: { keyHeader: { keyTTL: ttl } } },
  };
}

describe('KeyContentString', () => {
  it('loads value and binds save shortcut on mount', async () => {
    const { wrapper, client, $shortcut } = mountViewer();
    await flush();

    expect(client.getBuffer).toHaveBeenCalledWith(Buffer.from('key'));
    expect(wrapper.vm.content.toString()).toBe('value');
    expect($shortcut.bind).toHaveBeenCalledWith(
      'ctrl+s, ⌘+s',
      'key',
      expect.any(Function),
    );
  });

  it('execSave does nothing when viewer returns false', async () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);

    wrapper.vm.execSave();
    await wrapper.vm.$nextTick();

    expect(client.set).not.toHaveBeenCalled();
  });

  it('execSave saves content, refreshes and shows success', async () => {
    const { wrapper, client, $message } = mountViewer();
    const value = Buffer.from('new value');
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => value);
    client.set.mockImplementation(() => Promise.resolve('OK'));
    client.getBuffer.mockClear();

    wrapper.vm.execSave();
    await flush();

    expect(client.set).toHaveBeenCalledWith(Buffer.from('key'), value);
    expect(client.getBuffer).toHaveBeenCalledTimes(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('execSave shows error when redis reply is not OK', async () => {
    const { wrapper, client, $message } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('x'));
    client.set.mockImplementation(() => Promise.resolve('NO'));

    wrapper.vm.execSave();
    await flush();

    expect($message.error).toHaveBeenCalledWith({
      message: 'message.modify_failed',
      duration: 1000,
    });
  });

  it('execSave shows error when set rejects', async () => {
    const { wrapper, client, $message } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => Buffer.from('x'));
    client.set.mockImplementation(() => Promise.reject(new Error('boom')));

    wrapper.vm.execSave();
    await flush();

    expect($message.error).toHaveBeenCalledWith('boom');
  });

  it('setTTL calls expire when key TTL is positive', async () => {
    const { wrapper, client } = mountViewer();
    attachParentTTL(wrapper, '30');

    wrapper.vm.setTTL();

    expect(client.expire).toHaveBeenCalledWith(Buffer.from('key'), 30);
  });

  it('setTTL does not call expire when TTL is not positive', () => {
    const { wrapper, client } = mountViewer();
    attachParentTTL(wrapper, '-1');

    wrapper.vm.setTTL();

    expect(client.expire).not.toHaveBeenCalled();
  });

  it('setTTL reports expire error', async () => {
    const client = createClient({
      expire: jest.fn(() => Promise.reject(new Error('expire failed'))),
    });
    const { wrapper, $message } = mountViewer({ client });
    attachParentTTL(wrapper, '10');

    wrapper.vm.setTTL();
    await flush();

    expect($message.error).toHaveBeenCalledWith('Expire Error: expire failed');
  });

  it('dumpCommand copies SET command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.content = Buffer.from('abc');

    wrapper.vm.dumpCommand();

    expect($util.copyToClipboard).toHaveBeenCalledWith('SET "key" "abc"');
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.copy_success',
      duration: 800,
    });
  });
});
