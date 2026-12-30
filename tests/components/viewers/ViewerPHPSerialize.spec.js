/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import { serialize, unserialize } from 'php-serialize';
import ViewerPHPSerialize from '@/components/viewers/ViewerPHPSerialize.vue';

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

function mountViewer(props = {}, getRawContentImpl = () => '') {
  const getRawContent = jest.fn(getRawContentImpl);
  const $message = { error: jest.fn() };
  const wrapper = shallowMount(ViewerPHPSerialize, {
    propsData: {
      content: Buffer.from(serialize({ a: 1 })),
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

describe('ViewerPHPSerialize', () => {
  it('unserializes PHP content', () => {
    const { wrapper } = mountViewer({
      content: Buffer.from(serialize({ a: 1, b: 'two' })),
    });

    expect(wrapper.vm.newContent).toEqual(unserialize(serialize({ a: 1, b: 'two' })));
    expect(wrapper.vm.isPHPClass).toBe(false);
  });

  it('unserializes PHP string content', () => {
    const { wrapper } = mountViewer({ content: Buffer.from(serialize('hello')) });

    expect(wrapper.vm.newContent).toBe('hello');
  });

  it('marks incomplete PHP class content as PHP class and makes editor readonly', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('O:3:"Foo":0:{}') });

    expect(wrapper.vm.isPHPClass).toBe(true);
    expect(wrapper.vm.newContent).toEqual({ __PHP_Incomplete_Class_Name: 'Foo' });
    expect(wrapper.findComponent({ name: 'JsonEditor' }).props('readOnly')).toBe(true);
  });

  it('returns translated failure message for invalid PHP serialized content', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('not php serialized') });

    expect(wrapper.vm.newContent).toBe('message.php_unserialize_format_failed');
  });

  it('getContent serializes edited JSON object back to PHP serialized string', () => {
    const { wrapper } = mountViewer({}, () => '{"a":9}');

    expect(wrapper.vm.getContent()).toBe(serialize({ a: 9 }));
  });

  it('getContent reports error and returns false when edited JSON object is invalid', () => {
    const { wrapper, $message } = mountViewer({}, () => 'not-json');

    const result = wrapper.vm.getContent();

    expect(result).toBe(false);
    expect($message.error).toHaveBeenCalledWith({
      message: expect.stringContaining('Raw content is an object'),
      duration: 6000,
    });
  });

  it('getContent serializes plain string content', () => {
    const { wrapper } = mountViewer(
      { content: Buffer.from(serialize('hello')) },
      () => 'edited',
    );

    expect(wrapper.vm.getContent()).toBe(serialize('edited'));
  });
});
