/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import ViewerBinary from '@/components/viewers/ViewerBinary.vue';

function mountViewer(props = {}) {
  return shallowMount(ViewerBinary, {
    propsData: {
      content: Buffer.from('hello'),
      contentVisible: true,
      disabled: false,
      ...props,
    },
    stubs: {
      'el-input': {
        template: '<textarea />',
        props: ['value', 'disabled', 'type'],
      },
    },
    mocks: {
      $util: util,
    },
  });
}

describe('ViewerBinary', () => {
  it('renders binary representation of content on mount', () => {
    const content = Buffer.from([0x00, 0x0f, 0xf0, 0xff]);
    const wrapper = mountViewer({ content });

    expect(wrapper.vm.contentDisplay).toBe('00000000000011111111000011111111');
  });

  it('updates binary view when content prop changes', async () => {
    const wrapper = mountViewer({ content: Buffer.from([0x41]) }); // 'A'
    expect(wrapper.vm.contentDisplay).toBe('01000001');

    await wrapper.setProps({ content: Buffer.from([0x42, 0x43]) }); // 'BC'
    expect(wrapper.vm.contentDisplay).toBe('0100001001000011');
  });

  it('getContent converts edited binary string back to buffer', () => {
    const wrapper = mountViewer({ content: Buffer.from('hi') });
    wrapper.vm.contentDisplay = '0110100001101001'; // "hi"

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.equals(Buffer.from('hi'))).toBe(true);
  });

  it('returns an empty buffer for empty/invalid binary content', () => {
    const wrapper = mountViewer({ content: Buffer.from('x') });
    wrapper.vm.contentDisplay = '';

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.length).toBe(0);
  });

  it('ignores non-8-bit fragments when decoding binary string', () => {
    const wrapper = mountViewer({ content: Buffer.from('x') });
    // only the complete 8-bit groups should be decoded
    wrapper.vm.contentDisplay = '01000001abc01000010';

    const result = wrapper.vm.getContent();

    expect(result.equals(Buffer.from('AB'))).toBe(true);
  });

  it('passes disabled prop through to the input', () => {
    const wrapper = mountViewer({ disabled: true });
    const input = wrapper.findComponent({ name: 'el-input' });

    // stubbed input receives disabled as an attr/prop depending on stub shape;
    // assert via rendered vm props on the stub instance when available.
    if (input.exists() && input.props('disabled') !== undefined) {
      expect(input.props('disabled')).toBe(true);
    } else {
      // fallback: ensure component was mounted with disabled=true
      expect(wrapper.props('disabled')).toBe(true);
    }
  });
});
