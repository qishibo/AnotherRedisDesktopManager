/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import ViewerOverSize from '@/components/viewers/ViewerOverSize.vue';

function mountViewer(props = {}) {
  return shallowMount(ViewerOverSize, {
    propsData: {
      content: Buffer.from('hello world'),
      contentVisible: true,
      disabled: false,
      ...props,
    },
    stubs: {
      'el-alert': true,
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

describe('ViewerOverSize', () => {
  it('shows the full content when it is under firstChars limit', () => {
    const wrapper = mountViewer();

    expect(wrapper.vm.contentDisplay).toBe(
      'hello world...Show only the first 20000 characters, the rest has been hidden...',
    );
  });

  it('truncates content to firstChars and appends hint', async () => {
    const wrapper = mountViewer({ content: Buffer.from('abcdefghij') });
    wrapper.vm.firstChars = 4;
    await wrapper.vm.$nextTick();

    expect(wrapper.vm.contentDisplay).toBe(
      'abcd...Show only the first 4 characters, the rest has been hidden...',
    );
    expect(wrapper.vm.contentDisplay).not.toContain('efghij');
  });

  it('builds alert title from firstChars', () => {
    const wrapper = mountViewer();
    expect(wrapper.vm.alertTitle).toBe(
      'Size too large, show only the first 20000 characters and you cannot edit it.',
    );

    wrapper.vm.firstChars = 10;
    expect(wrapper.vm.alertTitle).toBe(
      'Size too large, show only the first 10 characters and you cannot edit it.',
    );
  });

  it('renders non printable bytes using escaped representation', () => {
    const wrapper = mountViewer({ content: Buffer.from([0x00, 0x41, 0xff, 0x42]) });
    wrapper.vm.firstChars = 3;

    expect(wrapper.vm.contentDisplay).toBe(
      '\\x00A\\xff...Show only the first 3 characters, the rest has been hidden...',
    );
  });

  it('always disables the text input', () => {
    const wrapper = mountViewer();
    const input = wrapper.findComponent({ name: 'ElInputStub' });

    expect(input.props('disabled')).toBe(true);
  });
});
