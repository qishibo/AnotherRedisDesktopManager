/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import ViewerHex from '@/components/viewers/ViewerHex.vue';

function mountViewer(props = {}) {
  return shallowMount(ViewerHex, {
    propsData: {
      content: Buffer.from('hello'),
      contentVisible: true,
      disabled: false,
      ...props,
    },
    stubs: {
      'el-input': {
        name: 'ElInputStub',
        template: '<textarea />',
        props: ['value', 'disabled', 'type'],
      },
    },
    mocks: {
      $util: util,
    },
  });
}

describe('ViewerHex', () => {
  it('renders escaped hex text on mount', () => {
    const wrapper = mountViewer({ content: Buffer.from([0x00, 0x41, 0xff]) });

    expect(wrapper.vm.contentDisplay).toBe('\\x00A\\xff');
  });

  it('escapes 5C 78 in binary content so save round-trips', () => {
    const content = Buffer.concat([Buffer.alloc(4, 0x41), Buffer.from([0x5c, 0x78, 0xff])]);
    const wrapper = mountViewer({ content });

    expect(wrapper.vm.contentDisplay).toBe('AAAA\\\\x\\xff');
    expect(wrapper.vm.getContent().equals(content)).toBe(true);
  });

  it('escapes backslashes in printable content', () => {
    const content = Buffer.from('C:\\Users\\x41\\xe1');
    const wrapper = mountViewer({ content });

    expect(wrapper.vm.contentDisplay).toBe('C:\\\\Users\\\\x41\\\\xe1');
    expect(wrapper.vm.getContent().equals(content)).toBe(true);

    const pathContent = Buffer.from('C:\\Users\\new');
    const pathWrapper = mountViewer({ content: pathContent });
    expect(pathWrapper.vm.contentDisplay).toBe('C:\\\\Users\\\\new');
    expect(pathWrapper.vm.getContent().equals(pathContent)).toBe(true);
  });

  it('updates display when content prop changes', async () => {
    const wrapper = mountViewer({ content: Buffer.from('A') });
    expect(wrapper.vm.contentDisplay).toBe('A');

    await wrapper.setProps({ content: Buffer.from([0x42, 0xff]) });
    expect(wrapper.vm.contentDisplay).toBe('B\\xff');
  });

  it('getContent converts edited hex string back to buffer', () => {
    const wrapper = mountViewer({ content: Buffer.from('hi') });
    wrapper.vm.contentDisplay = 'h\\x00i\\xff';

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.equals(Buffer.from([0x68, 0x00, 0x69, 0xff]))).toBe(true);
  });

  it('getContent returns empty buffer for empty display', () => {
    const wrapper = mountViewer();
    wrapper.vm.contentDisplay = '';

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.length).toBe(0);
  });

  it('passes disabled to the text input', () => {
    const wrapper = mountViewer({ disabled: true });
    const input = wrapper.findComponent({ name: 'ElInputStub' });

    expect(input.props('disabled')).toBe(true);
  });
});
