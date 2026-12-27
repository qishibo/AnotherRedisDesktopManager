/**
 * @jest-environment jsdom
 */
import zlib from 'zlib';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import ViewerDeflateRaw from '@/components/viewers/ViewerDeflateRaw.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

function mountViewer(props = {}) {
  const getRawContent = jest.fn(() => Buffer.from('edited'));
  const wrapper = shallowMount(ViewerDeflateRaw, {
    propsData: {
      content: zlib.deflateRawSync(Buffer.from('hello')),
      ...props,
    },
    stubs: {
      JsonEditor: {
        name: 'JsonEditor',
        template: '<div />',
        props: ['content', 'readOnly'],
        methods: { getRawContent },
      },
    },
    mocks: {
      $util: util,
      $t: key => key,
      $message: { error: jest.fn() },
    },
  });

  return { wrapper, getRawContent };
}

describe('ViewerDeflateRaw', () => {
  it('inflates raw deflate content in formatStr', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.formatStr).toBe('hello');
  });

  it('returns parsed JSON object for raw deflated JSON', () => {
    const { wrapper } = mountViewer({
      content: zlib.deflateRawSync(Buffer.from('{"a":1}')),
    });

    expect(wrapper.vm.newContent).toEqual({ a: 1 });
  });

  it('returns plain string for non-JSON content', () => {
    const { wrapper } = mountViewer({
      content: zlib.deflateRawSync(Buffer.from('plain text')),
    });

    expect(wrapper.vm.newContent).toBe('plain text');
  });

  it('returns failure message for invalid deflateRaw content', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('not deflate raw') });

    expect(wrapper.vm.formatStr).toBe(false);
    expect(wrapper.vm.newContent).toBe('Zlib DeflateRaw Parse Failed!');
  });

  it('getContent raw-deflates editor raw content', () => {
    const { wrapper, getRawContent } = mountViewer();

    const result = wrapper.vm.getContent();

    expect(getRawContent).toHaveBeenCalledWith(true);
    expect(zlib.inflateRawSync(result).toString()).toBe('edited');
  });

  it('copyContent returns decompressed content', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.copyContent()).toBe('hello');
  });
});
