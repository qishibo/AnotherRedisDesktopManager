/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import KeyContentReJson from '@/components/contents/KeyContentReJson.vue';

jest.mock('@/components/FormatViewer', () => ({
  name: 'FormatViewer',
  template: '<div />',
}));

const flush = () => new Promise(resolve => setTimeout(resolve, 0));

function createClient(overrides = {}) {
  return {
    callBuffer: jest.fn(() => Promise.resolve(Buffer.from('{"a":1}'))),
    call: jest.fn(() => Promise.resolve('OK')),
    expire: jest.fn(() => Promise.resolve(1)),
    ...overrides,
  };
}

function mountViewer(options = {}) {
  const client = options.client || createClient();
  const $message = { success: jest.fn(), error: jest.fn() };
  const $util = { ...util, copyToClipboard: jest.fn() };
  const $shortcut = { bind: jest.fn() };
  const wrapper = shallowMount(KeyContentReJson, {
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

describe('KeyContentReJson', () => {
  it('loads JSON content and binds shortcut on mount', async () => {
    const { wrapper, client, $shortcut } = mountViewer();
    await flush();

    expect(client.callBuffer).toHaveBeenCalledWith('JSON.GET', [Buffer.from('key')]);
    expect(wrapper.vm.content.toString()).toBe('{"a":1}');
    expect($shortcut.bind).toHaveBeenCalledWith(
      'ctrl+s, ⌘+s',
      'key',
      expect.any(Function),
    );
  });

  it('execSave skips when viewer returns false', async () => {
    const { wrapper, client } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => false);

    wrapper.vm.execSave();
    await wrapper.vm.$nextTick();

    expect(client.call).not.toHaveBeenCalled();
  });

  it('execSave rejects invalid JSON', () => {
    const { wrapper, client, $message } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => 'not json');

    wrapper.vm.execSave();

    expect(client.call).not.toHaveBeenCalled();
    expect($message.error).toHaveBeenCalledWith('message.json_format_failed');
  });

  it('execSave saves valid JSON and refreshes', async () => {
    const { wrapper, client, $message } = mountViewer();
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => '{"a":2}');
    client.callBuffer.mockClear();

    wrapper.vm.execSave();
    await flush();

    expect(client.call).toHaveBeenCalledWith(
      'JSON.SET',
      [Buffer.from('key'), '$', '{"a":2}'],
    );
    expect(client.callBuffer).toHaveBeenCalledTimes(1);
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.modify_success',
      duration: 1000,
    });
  });

  it('execSave reports failed reply and rejected call', async () => {
    const client = createClient({
      call: jest.fn()
        .mockResolvedValueOnce('NO')
        .mockRejectedValueOnce(new Error('call failed')),
    });
    const { wrapper, $message } = mountViewer({ client });
    wrapper.vm.$refs.formatViewer.getContent = jest.fn(() => '{"a":2}');

    wrapper.vm.execSave();
    await flush();
    expect($message.error).toHaveBeenCalledWith({
      message: 'message.modify_failed',
      duration: 1000,
    });

    wrapper.vm.execSave();
    await flush();
    expect($message.error).toHaveBeenCalledWith('call failed');
  });

  it('setTTL expires key only when positive TTL', async () => {
    const { wrapper, client } = mountViewer();
    attachParentTTL(wrapper, '60');

    wrapper.vm.setTTL();
    expect(client.expire).toHaveBeenCalledWith(Buffer.from('key'), 60);

    attachParentTTL(wrapper, '0');
    client.expire.mockClear();
    wrapper.vm.setTTL();
    expect(client.expire).not.toHaveBeenCalled();
  });

  it('dumpCommand copies JSON.SET command', () => {
    const { wrapper, $util, $message } = mountViewer();
    wrapper.vm.content = Buffer.from('{"a":1}');

    wrapper.vm.dumpCommand();

    expect($util.copyToClipboard).toHaveBeenCalledWith(
      'JSON.SET "key" . "{\\"a\\":1}"',
    );
    expect($message.success).toHaveBeenCalledWith({
      message: 'message.copy_success',
      duration: 800,
    });
  });
});
