/**
 * @jest-environment jsdom
 */
import { shallowMount } from '@vue/test-utils';
import ViewerText from '@/components/viewers/ViewerText.vue';

function mountViewer(props = {}, confirmImpl = () => Promise.resolve()) {
  const $confirm = jest.fn(confirmImpl);
  const wrapper = shallowMount(ViewerText, {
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
      $t: key => key,
      $confirm,
    },
  });

  return { wrapper, $confirm };
}

describe('ViewerText', () => {
  it('initializes display content from content buffer', () => {
    const { wrapper } = mountViewer({ content: Buffer.from('hello world') });

    expect(wrapper.vm.contentDisplay).toBe('hello world');
    expect(wrapper.vm.oldContentDisplay).toBe('hello world');
  });

  it('updates display and oldContentDisplay when content changes', async () => {
    const { wrapper } = mountViewer();

    await wrapper.setProps({ content: Buffer.from('new value') });

    expect(wrapper.vm.contentDisplay).toBe('new value');
    expect(wrapper.vm.oldContentDisplay).toBe('new value');
  });

  it('returns original content when invisible and not confirmed', () => {
    const content = Buffer.from('hello');
    const { wrapper } = mountViewer({ content, contentVisible: false });

    expect(wrapper.vm.getContent()).toBe(content);
  });

  it('returns edited buffer when content is visible', () => {
    const { wrapper } = mountViewer({
      content: Buffer.from('hello'),
      contentVisible: true,
    });
    wrapper.vm.contentDisplay = 'edited';

    const result = wrapper.vm.getContent();

    expect(Buffer.isBuffer(result)).toBe(true);
    expect(result.toString()).toBe('edited');
  });

  it('returns edited buffer after change confirmed even when invisible', async () => {
    const { wrapper } = mountViewer({
      content: Buffer.from('hello'),
      contentVisible: false,
    });
    wrapper.vm.contentDisplay = 'edited';
    wrapper.vm.confirmChange = true;

    expect(wrapper.vm.getContent().toString()).toBe('edited');
  });

  it('does not ask for confirmation when content is visible', () => {
    const { wrapper, $confirm } = mountViewer({ contentVisible: true });

    wrapper.vm.inputContent('changed');

    expect($confirm).not.toHaveBeenCalled();
  });

  it('does not ask for confirmation again after change confirmed', () => {
    const { wrapper, $confirm } = mountViewer({ contentVisible: false });
    wrapper.vm.confirmChange = true;

    wrapper.vm.inputContent('changed');

    expect($confirm).not.toHaveBeenCalled();
  });

  it('asks for confirmation and accepts edit when visible content is modified', async () => {
    const { wrapper, $confirm } = mountViewer({ contentVisible: false });

    wrapper.vm.inputContent('changed');
    expect($confirm).toHaveBeenCalledWith('message.confirm_modify_unvisible_content');

    await Promise.resolve();
    await wrapper.vm.$nextTick();
    expect(wrapper.vm.confirmChange).toBe(true);
  });

  it('restores previous value when confirmation is rejected', async () => {
    const { wrapper } = mountViewer(
      { content: Buffer.from('hello'), contentVisible: false },
      () => Promise.reject(new Error('cancel')),
    );
    wrapper.vm.contentDisplay = 'changed';

    wrapper.vm.inputContent('changed');
    await Promise.resolve();
    await Promise.resolve();
    await wrapper.vm.$nextTick();

    expect(wrapper.vm.confirmChange).toBe(false);
    expect(wrapper.vm.contentDisplay).toBe('hello');
  });

  it('passes disabled to the text input', () => {
    const { wrapper } = mountViewer({ disabled: true });
    const input = wrapper.findComponent({ name: 'ElInputStub' });

    expect(input.props('disabled')).toBe(true);
  });
});
