/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import { decode, encode } from 'algo-msgpack-with-bigint';
import ViewerMsgpack from '@/components/viewers/ViewerMsgpack.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

function mountViewer(props = {}, getRawContentImpl = () => '') {
  const getRawContent = jest.fn(getRawContentImpl);
  const $message = { error: jest.fn() };
  const wrapper = shallowMount(ViewerMsgpack, {
    propsData: {
      content: Buffer.from(encode({ a: 1, b: 'two' })),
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
      $t: key => key,
      $message,
    },
  });

  return { wrapper, getRawContent, $message };
}

describe('ViewerMsgpack', () => {
  it('decodes msgpack content', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.newContent).toEqual({ a: 1, b: 'two' });
  });

  it('returns translated failure message for invalid msgpack', () => {
    const { wrapper } = mountViewer({ content: Buffer.from([0xc1]) });

    expect(wrapper.vm.newContent).toBe('message.msgpack_format_failed');
  });

  it('getContent encodes edited JSON object back to msgpack buffer', () => {
    const { wrapper, getRawContent } = mountViewer({}, () => '{"a":9,"b":"changed"}');

    const result = wrapper.vm.getContent();

    expect(getRawContent).toHaveBeenCalled();
    expect(Buffer.isBuffer(result)).toBe(true);
    expect(decode(result)).toEqual({ a: 9, b: 'changed' });
  });

  it('getContent reports error and returns false when edited object JSON is invalid', () => {
    const { wrapper, $message } = mountViewer({}, () => 'not-json');

    const result = wrapper.vm.getContent();

    expect(result).toBe(false);
    expect($message.error).toHaveBeenCalledWith({
      message: expect.stringContaining('Raw content is an object'),
      duration: 6000,
    });
  });

  it('getContent encodes raw string when decoded content is a string', () => {
    const { wrapper } = mountViewer({ content: Buffer.from(encode('hello')) }, () => 'hello');

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(decode(result)).toBe('hello');
  });

  it('copyContent stringifies decoded object', () => {
    const { wrapper } = mountViewer();

    expect(wrapper.vm.copyContent()).toBe('{"a":1,"b":"two"}');
  });

  it('copyContent returns decoded string content directly', () => {
    const { wrapper } = mountViewer({ content: Buffer.from(encode('hello')) });

    expect(wrapper.vm.copyContent()).toBe('hello');
  });
});
