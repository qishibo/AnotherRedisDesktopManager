/**
 * @jest-environment jsdom
 */
import zlib from 'zlib';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import ViewerGzip from '@/components/viewers/ViewerGzip.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

function mountViewer(props = {}) {
  const getRawContent = jest.fn(() => Buffer.from('edited'));
  const wrapper = shallowMount(ViewerGzip, {
    propsData: {
      content: zlib.gzipSync(Buffer.from('hello')),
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

describe('ViewerGzip', () => {
  it('decompresses gzip content in formatStr', () => {
    const { wrapper } = mountViewer();
    expect(wrapper.vm.formatStr).toBe('hello');
  });

  it('returns parsed JSON object for gzip-compressed JSON', () => {
    const { wrapper } = mountViewer({
      content: zlib.gzipSync(Buffer.from('{"a":1}')),
    });

    expect(wrapper.vm.newContent).toEqual({ a: 1 });
  });

  it('returns plain string for non-JSON content', () => {
    const { wrapper } = mountViewer({
      content: zlib.gzipSync(Buffer.from('plain text')),
    });

    expect(wrapper.vm.newContent).toBe('plain text');
  });

  it('returns failure message for invalid gzip content', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('not gzip') });

    expect(wrapper.vm.formatStr).toBe(false);
    expect(wrapper.vm.newContent).toBe('Zlib Gzip Parse Failed!');
  });

  it('getContent gzips editor raw content', () => {
    const { wrapper, getRawContent } = mountViewer();

    const result = wrapper.vm.getContent();

    expect(getRawContent).toHaveBeenCalledWith(true);
    expect(zlib.gunzipSync(result).toString()).toBe('edited');
  });

  it('copyContent returns decompressed content', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.copyContent()).toBe('hello');
  });
});
