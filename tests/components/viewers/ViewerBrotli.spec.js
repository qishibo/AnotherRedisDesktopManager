/**
 * @jest-environment jsdom
 */
import zlib from 'zlib';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import ViewerBrotli from '@/components/viewers/ViewerBrotli.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

function mountViewer(props = {}) {
  const getRawContent = jest.fn(() => Buffer.from('edited'));
  const wrapper = shallowMount(ViewerBrotli, {
    propsData: {
      content: zlib.brotliCompressSync(Buffer.from('hello')),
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

describe('ViewerBrotli', () => {
  it('decompresses brotli content in formatStr', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.formatStr).toBe('hello');
  });

  it('returns parsed JSON object for brotli-compressed JSON', () => {
    const { wrapper } = mountViewer({
      content: zlib.brotliCompressSync(Buffer.from('{"a":1}')),
    });

    expect(wrapper.vm.newContent).toEqual({ a: 1 });
  });

  it('returns plain string for non-JSON content', () => {
    const { wrapper } = mountViewer({
      content: zlib.brotliCompressSync(Buffer.from('plain text')),
    });

    expect(wrapper.vm.newContent).toBe('plain text');
  });

  it('returns failure message for invalid brotli content', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('not brotli') });

    expect(wrapper.vm.formatStr).toBe(false);
    expect(wrapper.vm.newContent).toBe('Zlib Brotli Parse Failed!');
  });

  it('getContent brotli-compresses editor raw content', () => {
    const { wrapper, getRawContent } = mountViewer();

    const result = wrapper.vm.getContent();

    expect(getRawContent).toHaveBeenCalledWith(true);
    expect(zlib.brotliDecompressSync(result).toString()).toBe('edited');
  });

  it('copyContent returns decompressed content', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.copyContent()).toBe('hello');
  });
});
