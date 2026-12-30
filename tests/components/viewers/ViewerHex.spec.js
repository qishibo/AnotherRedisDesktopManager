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
