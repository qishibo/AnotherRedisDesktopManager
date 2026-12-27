/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import ViewerJson from '@/components/viewers/ViewerJson.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

function mountViewer(props = {}, getContentImpl = () => '') {
  const getContent = jest.fn(getContentImpl);
  const wrapper = shallowMount(ViewerJson, {
    propsData: {
      content: Buffer.from('{"a":1}'),
      disabled: false,
      ...props,
    },
    stubs: {
      JsonEditor: {
        name: 'JsonEditor',
        template: '<div />',
        props: ['content', 'readOnly'],
        methods: { getContent },
      },
    },
    mocks: {
      $t: key => key,
      $message: { error: jest.fn() },
    },
  });

  return { wrapper, getContent };
}

describe('ViewerJson', () => {
  it('parses JSON object content', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('{"a":1,"b":[2,3]}') });

    expect(wrapper.vm.newContent).toEqual({ a: 1, b: [2, 3] });
  });

  it('returns raw string when content is not valid JSON', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('not json') });

    expect(wrapper.vm.newContent).toBe('not json');
  });

  it('marks quoted JSON string content as jsonIsString', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('"hello"') });

    expect(wrapper.vm.newContent).toBe('hello');
    expect(wrapper.vm.jsonIsString).toBe(true);
  });

  it('does not set jsonIsString for normal JSON object', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('{"a":1}') });

    expect(wrapper.vm.jsonIsString).toBeFalsy();
  });

  it('passes disabled to JsonEditor readOnly', () => {
    const { wrapper } = mountViewer({ disabled: true });
    const editor = wrapper.findComponent({ name: 'JsonEditor' });

    expect(editor.props('readOnly')).toBe(true);
  });

  it('getContent returns false when editor content is empty', () => {
    const { wrapper } = mountViewer({}, () => '');

    expect(wrapper.vm.getContent()).toBe(false);
  });

  it('getContent returns editor content as is for normal JSON', () => {
    const edited = '{"a":2}';
    const { wrapper } = mountViewer({}, () => edited);

    expect(wrapper.vm.getContent()).toBe(edited);
  });

  it('getContent stringifies content when original content was a JSON string', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('"hello"') }, () => 'edited');

    expect(wrapper.vm.getContent()).toBe('"edited"');
  });

  it('getContent escapes object content when original content was a JSON string', () => {
    const { wrapper } = mountViewer(
      { content: Buffer.from('"{\\"a\\":1}"') },
      () => '{"a":1}',
    );

    expect(wrapper.vm.getContent()).toBe('"{\\"a\\":1}"');
  });
});
