/**
 * @jest-environment jsdom
 */
import { EventEmitter } from 'events';
import { shallowMount } from '@vue/test-utils';
import util from '@/util';
import MemoryAnalysis from '@/components/MemoryAnalysis.vue';

jest.mock('vue-virtual-scroller', () => ({
  RecycleScroller: { name: 'RecycleScroller', template: '<div />' },
}));

function scanMatch(folder) {
  const stream = Object.assign(new EventEmitter(), { pause: jest.fn(), resume: jest.fn() });
  const client = { scanBufferStream: jest.fn(() => stream) };

  shallowMount(MemoryAnalysis, {
    propsData: { client, pattern: folder },
    mocks: {
      $t: key => key,
      $util: util,
      $shortcut: { bind: jest.fn(), deleteScope: jest.fn() },
    },
    stubs: ['el-card', 'el-tag', 'el-button', 'el-input', 'el-popover'],
  });

  return client.scanBufferStream.mock.calls[0][0].match;
}

describe('MemoryAnalysis folder scan', () => {
  it.each([
    ['user:', 'user:*'],
    ['log[1]:', 'log\\[1\\]:*'],
    ['a*:', 'a\\*:*'],
    ['q?:', 'q\\?:*'],
    ['a\\b:', 'a\\\\b:*'],
  ])('scans folder %s literally', (folder, match) => {
    expect(scanMatch(folder)).toBe(match);
  });

  it('scans every key when no folder is given', () => {
    expect(scanMatch(undefined)).toBe('*');
  });
});
