/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import { ObjectInputStream } from 'java-object-serialization';
import ViewerJavaSerialize from '@/components/viewers/ViewerJavaSerialize.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

jest.mock('java-object-serialization', () => ({
  ObjectInputStream: jest.fn(),
}));

function mountViewer(props = {}, getRawContentImpl = () => 'raw') {
  const getRawContent = jest.fn(getRawContentImpl);
  const $message = { error: jest.fn() };
  const wrapper = shallowMount(ViewerJavaSerialize, {
    propsData: {
      content: Buffer.from('java-bytes'),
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

describe('ViewerJavaSerialize', () => {
  beforeEach(() => {
    ObjectInputStream.mockReset();
  });

  it('unserializes primitive java value', () => {
    ObjectInputStream.mockImplementation(() => ({
      readObject: () => 'primitive',
    }));
    const { wrapper } = mountViewer();

    expect(wrapper.vm.newContent).toBe('primitive');
  });

  it('unserializes java object and converts fields map to array', () => {
    ObjectInputStream.mockImplementation(() => ({
      readObject: () => ({
        name: 'Tom',
        fields: new Map([
          ['age', 18],
          ['active', true],
        ]),
      }),
    }));
    const { wrapper } = mountViewer();

    expect(wrapper.vm.newContent).toEqual({
      name: 'Tom',
      fields: [{ age: 18 }, { active: true }],
    });
  });

  it('returns failure message when java unserialize fails', () => {
    ObjectInputStream.mockImplementation(() => ({
      readObject: () => {
        throw new Error('bad stream');
      },
    }));
    const { wrapper } = mountViewer();

    expect(wrapper.vm.newContent).toBe('Java unserialize failed!');
  });

  it('getContent is readonly and reports error', () => {
    ObjectInputStream.mockImplementation(() => ({
      readObject: () => ({}),
    }));
    const { wrapper, $message } = mountViewer();

    expect(wrapper.vm.getContent()).toBe(false);
    expect($message.error).toHaveBeenCalledWith('Java unserialization is readonly now!');
  });

  it('copyContent returns editor raw content', () => {
    ObjectInputStream.mockImplementation(() => ({
      readObject: () => ({}),
    }));
    const { wrapper } = mountViewer({}, () => '{"a":1}');

    expect(wrapper.vm.copyContent()).toBe('{"a":1}');
  });

  it('renders JsonEditor as readonly', () => {
    ObjectInputStream.mockImplementation(() => ({
      readObject: () => ({}),
    }));
    const { wrapper } = mountViewer();

    expect(wrapper.findComponent({ name: 'JsonEditor' }).props('readOnly')).toBe(true);
  });
});
