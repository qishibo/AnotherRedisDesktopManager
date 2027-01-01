/**
 * @jest-environment jsdom
 */
import { EventEmitter } from 'events';
import { shallowMount } from '@vue/test-utils';
import DeleteBatch from '@/components/DeleteBatch.vue';

jest.mock('vue-virtual-scroller', () => ({
  RecycleScroller: { name: 'RecycleScroller', template: '<div />' },
}));

function scanMatch(folder) {
  const stream = Object.assign(new EventEmitter(), { pause: jest.fn(), resume: jest.fn() });
  const client = { scanBufferStream: jest.fn(() => stream) };

  shallowMount(DeleteBatch, {
    propsData: { client, rule: { pattern: [folder] } },
    mocks: { $t: key => key },
    stubs: ['el-card', 'el-tag', 'el-button'],
  });

  return client.scanBufferStream.mock.calls[0][0].match;
}

describe('DeleteBatch folder scan', () => {
  it.each([
    ['user:', 'user:*'],
    ['log[1]:', 'log\\[1\\]:*'],
    ['a*:', 'a\\*:*'],
    ['q?:', 'q\\?:*'],
    ['a\\b:', 'a\\\\b:*'],
  ])('scans folder %s literally', (folder, match) => {
    expect(scanMatch(folder)).toBe(match);
  });
});
