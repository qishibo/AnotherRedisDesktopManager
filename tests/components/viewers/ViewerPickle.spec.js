/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import { Parser } from 'pickleparser';
import ViewerPickle from '@/components/viewers/ViewerPickle.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

jest.mock('pickleparser', () => ({
  Parser: jest.fn(),
}));

function mountViewer(props = {}, getRawContentImpl = () => 'raw') {
  const getRawContent = jest.fn(getRawContentImpl);
  const $message = { error: jest.fn() };
  const wrapper = shallowMount(ViewerPickle, {
    propsData: {
      content: Buffer.from('pickle-bytes'),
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

describe('ViewerPickle', () => {
  beforeEach(() => {
    Parser.mockReset();
  });

  it('parses pickle content', () => {
    Parser.mockImplementation(() => ({ parse: () => ({ a: 1 }) }));
    const { wrapper } = mountViewer();

    expect(wrapper.vm.newContent).toEqual({ a: 1 });
    expect(Parser).toHaveBeenCalledTimes(1);
  });

  it('returns failure message when pickle parsing fails', () => {
    Parser.mockImplementation(() => ({
      parse: () => {
        throw new Error('bad pickle');
      },
    }));
    const { wrapper } = mountViewer();

    expect(wrapper.vm.newContent).toBe('Pickle parsed failed!');
  });

  it('getContent is readonly and reports error', () => {
    Parser.mockImplementation(() => ({ parse: () => ({}) }));
    const { wrapper, $message } = mountViewer();

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('Pickle is readonly now!');
  });

  it('copyContent returns editor raw content', () => {
    Parser.mockImplementation(() => ({ parse: () => ({}) }));
    const { wrapper } = mountViewer({}, () => '{"a":1}');

    expect(wrapper.vm.copyContent()).toBe('{"a":1}');
  });
});
