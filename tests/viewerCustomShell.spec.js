/**
 * @jest-environment jsdom
 */
import fs from 'fs';
import os from 'os';
import path from 'path';
import childProcess from 'child_process';
import { shallowMount } from '@vue/test-utils';
import storage from '@/storage';
import ViewerCustom from '@/components/viewers/ViewerCustom.vue';
import splitParams from '@/splitParams';

jest.mock('child_process', () => {
  const actual = jest.requireActual('child_process');
  return {
    ...actual,
    execFile: jest.fn(),
    exec: jest.fn(),
  };
});

jest.mock('@/storage', () => ({
  getCustomFormatter: jest.fn(),
}));

jest.mock('electron', () => ({
  ipcRenderer: {
    invoke: jest.fn(() => Promise.resolve(require('os').tmpdir())),
  },
}));

jest.mock('@/components/JsonEditor', () => ({
  name: 'JsonEditor',
  render: h => h('div'),
}));

const actualChildProcess = jest.requireActual('child_process');

function createVm(options = {}) {
  const hasFormatter = Object.prototype.hasOwnProperty.call(options, 'formatter');
  const formatter = hasFormatter
    ? options.formatter
    : { name: 'test', command: '/bin/echo', params: '--value "{VALUE}"' };
  const content = Object.prototype.hasOwnProperty.call(options, 'content')
    ? options.content
    : Buffer.from('hello');
  const redisKey = Object.prototype.hasOwnProperty.call(options, 'redisKey')
    ? options.redisKey
    : Buffer.from('test:key');
  const dataMap = options.dataMap || {};

  storage.getCustomFormatter.mockReturnValue(formatter);

  const wrapper = shallowMount(ViewerCustom, {
    propsData: {
      name: formatter ? formatter.name : 'test',
      content,
      redisKey,
      dataMap,
    },
    stubs: {
      JsonEditor: true,
      'el-button': true,
    },
    mocks: {
      $t: key => key,
      $util: {
        isJson: () => false,
        cutString(str, maxLength = 20) {
          const s = String(str);
          return s.length <= maxLength ? s : `${s.slice(0, maxLength)}...`;
        },
        copyToClipboard: jest.fn(),
      },
      $message: {
        error: jest.fn(),
      },
    },
  });

  return wrapper;
}

async function waitFor(predicate, timeout = 3000) {
  const start = Date.now();
  while (Date.now() - start < timeout) {
    if (predicate()) {
      return;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise(resolve => setTimeout(resolve, 10));
  }
  throw new Error('Timed out waiting for condition');
}

function tempMarker(name) {
  return path.join(
    os.tmpdir(),
    `ardm_${name}_${process.pid}_${Date.now()}_${Math.random().toString(16).slice(2)}`,
  );
}

beforeEach(() => {
  jest.clearAllMocks();
  childProcess.execFile.mockImplementation((command, args, callback) => (
    actualChildProcess.execFile(command, args, callback)
  ));
  childProcess.exec.mockImplementation((command, callback) => (
    actualChildProcess.exec(command, callback)
  ));
});

describe('splitParams', () => {
  it('splits templates into argv tokens and strips quotes', () => {
    expect(splitParams('')).toEqual([]);
    expect(splitParams('   ')).toEqual([]);
    expect(splitParams('--key {KEY} --value="{VALUE}" {HEX}')).toEqual([
      '--key',
      '{KEY}',
      '--value={VALUE}',
      '{HEX}',
    ]);
    expect(splitParams('--value "hello world" --key=\'a b\'')).toEqual([
      '--value',
      'hello world',
      '--key=a b',
    ]);
    expect(splitParams('--a "x \\"y\\" \\\\z"')).toEqual(['--a', 'x "y" \\z']);
    expect(splitParams('--path "C:\\new\\{VALUE}"')).toEqual(['--path', 'C:\\new\\{VALUE}']);
    expect(splitParams('--key="{KEY}"suffix')).toEqual(['--key={KEY}suffix']);
  });
});

describe('ViewerCustom command execution', () => {
  it('passes VALUE payload with $(...) literally via execFile and never executes it', async () => {
    const marker = tempMarker('value');
    const payload = `$(touch ${marker})`;
    const wrapper = createVm({
      formatter: { name: 'test', command: '/bin/echo', params: '--value "{VALUE}"' },
      content: Buffer.from(payload),
      redisKey: Buffer.from('poc:value'),
    });

    try {
      await waitFor(() => wrapper.vm.execResult !== '');

      expect(fs.existsSync(marker)).toBe(false);
      expect(childProcess.exec).not.toHaveBeenCalled();
      expect(childProcess.execFile).toHaveBeenCalledTimes(1);
      expect(childProcess.execFile).toHaveBeenCalledWith(
        '/bin/echo',
        ['--value', payload],
        expect.any(Function),
      );
      expect(wrapper.vm.execResult).toContain(payload);
    } finally {
      fs.rmSync(marker, { force: true });
    }
  });

  it('passes KEY payload with $(...) literally via execFile and never executes it', async () => {
    const marker = tempMarker('key');
    const redisKey = `poc:key$(touch ${marker})`;
    const content = Buffer.from('hi');
    const wrapper = createVm({
      formatter: { name: 'test', command: '/bin/echo', params: '{HEX} --key={KEY}' },
      content,
      redisKey: Buffer.from(redisKey),
    });

    try {
      await waitFor(() => wrapper.vm.execResult !== '');

      expect(fs.existsSync(marker)).toBe(false);
      expect(childProcess.exec).not.toHaveBeenCalled();
      expect(childProcess.execFile).toHaveBeenCalledWith(
        '/bin/echo',
        [content.toString('hex'), `--key=${redisKey}`],
        expect.any(Function),
      );
    } finally {
      fs.rmSync(marker, { force: true });
    }
  });

  it('escapes metacharacters in fullCommand so the copied command is safe to run', async () => {
    const marker = tempMarker('display');
    const payload = `$(touch ${marker}) "quoted" $HOME \`id\``;
    const wrapper = createVm({
      formatter: { name: 'test', command: '/bin/echo', params: '--value="{VALUE}"' },
      content: Buffer.from(payload),
      redisKey: Buffer.from('poc:display'),
    });

    try {
      await waitFor(() => wrapper.vm.execResult !== '');

      const { fullCommand } = wrapper.vm;
      expect(fs.existsSync(marker)).toBe(false);
      expect(fullCommand).toContain(`\\$(touch ${marker})`);
      expect(fullCommand).toContain('\\"quoted\\"');
      expect(fullCommand).toContain('\\$HOME');

      const displayedOutput = actualChildProcess
        .execSync(fullCommand, { encoding: 'utf8' })
        .trim();
      expect(fs.existsSync(marker)).toBe(false);
      expect(displayedOutput).toContain(payload);
    } finally {
      fs.rmSync(marker, { force: true });
    }
  });

  it('truncates long VALUE in previewCommand but keeps full content in fullCommand', async () => {
    const longValue = 'a'.repeat(120);
    const wrapper = createVm({
      formatter: { name: 'test', command: '/bin/echo', params: '--value "{VALUE}"' },
      content: Buffer.from(longValue),
      redisKey: Buffer.from('poc:preview'),
    });

    await waitFor(() => wrapper.vm.execResult !== '');

    expect(wrapper.vm.previewCommand).toContain(`${'a'.repeat(50)}...`);
    expect(wrapper.vm.previewCommand).not.toContain(longValue);
    expect(wrapper.vm.fullCommand).toContain(longValue);
    expect(childProcess.execFile).toHaveBeenCalledWith(
      '/bin/echo',
      ['--value', longValue],
      expect.any(Function),
    );
  });

  it('writes HEX_FILE for long content and passes its path to the script', async () => {
    const content = Buffer.alloc(5000, 0x61);
    const hexStr = content.toString('hex');
    const redisKey = Buffer.from('poc:long');
    const expectedFile = path.join(os.tmpdir(), `ardm_cv_${redisKey.toString('hex')}`);
    const wrapper = createVm({
      formatter: { name: 'test', command: '/bin/echo', params: '--file {HEX_FILE} --hex {HEX}' },
      content,
      redisKey,
    });

    try {
      fs.rmSync(expectedFile, { force: true });
      await waitFor(() => wrapper.vm.execResult !== '');

      expect(childProcess.exec).not.toHaveBeenCalled();
      expect(childProcess.execFile).toHaveBeenCalledWith(
        '/bin/echo',
        ['--file', expectedFile, '--hex', '<Use {HEX_FILE} Instead!>'],
        expect.any(Function),
      );
      expect(fs.readFileSync(expectedFile, 'utf8')).toBe(hexStr);
    } finally {
      fs.rmSync(expectedFile, { force: true });
    }
  });

  it('returns a config error when formatter is missing', () => {
    const wrapper = createVm({
      formatter: null,
      content: Buffer.from('hello'),
      redisKey: Buffer.from('poc:none'),
    });

    expect(wrapper.vm.execResult).toBe('Command Error, Check Config!');
    expect(wrapper.vm.fullCommand).toBe('');
    expect(wrapper.vm.previewCommand).toBe('');
  });
});

describe('template forms and copied command safety', () => {
  const templateCases = [
    [
      '--value="{VALUE}" (equals + quotes)',
      scriptPath => `"${scriptPath}" --value="{VALUE}"`,
      value => [`--value=${value}`],
    ],
    [
      '--value={VALUE} (equals + no quotes)',
      scriptPath => `"${scriptPath}" --value={VALUE}`,
      value => [`--value=${value}`],
    ],
    [
      '--value "{VALUE}" (space + quotes)',
      scriptPath => `"${scriptPath}" --value "{VALUE}"`,
      value => ['--value', value],
    ],
    [
      '--value {VALUE} (space + no quotes)',
      scriptPath => `"${scriptPath}" --value {VALUE}`,
      value => ['--value', value],
    ],
  ];

  it.each(templateCases)(
    'keeps argv identical between execFile and copied command for %s',
    async (name, buildParams, expectedArgs) => {
      const scriptPath = `${tempMarker('argv')}.js`;
      const marker = tempMarker('copy');
      const markerBacktick = tempMarker('copy_bt');
      const payload = `$(touch ${marker}) \`touch ${markerBacktick}\` $HOME "dq" 'sq' \\ ; | &`;
      fs.writeFileSync(
        scriptPath,
        'process.stdout.write(JSON.stringify(process.argv.slice(2)));',
      );
      const wrapper = createVm({
        formatter: {
          name: 'test',
          command: process.execPath,
          params: buildParams(scriptPath),
        },
        content: Buffer.from(payload),
        redisKey: Buffer.from('poc:copy'),
      });

      try {
        await waitFor(() => wrapper.vm.execResult !== '');

        const expected = expectedArgs(payload);
        expect(fs.existsSync(marker)).toBe(false);
        expect(fs.existsSync(markerBacktick)).toBe(false);
        expect(childProcess.exec).not.toHaveBeenCalled();
        expect(childProcess.execFile).toHaveBeenCalledWith(
          process.execPath,
          [scriptPath, ...expected],
          expect.any(Function),
        );
        expect(JSON.parse(wrapper.vm.execResult)).toEqual(expected);

        const { fullCommand } = wrapper.vm;
        expect(fullCommand).toContain('\\$HOME');
        expect(fullCommand).toContain('\\"dq\\"');
        expect(fullCommand).toContain('\\`touch');
        expect(fullCommand).toContain('\\\\');

        const copiedOutput = actualChildProcess
          .execSync(fullCommand, { encoding: 'utf8' })
          .trim();
        expect(fs.existsSync(marker)).toBe(false);
        expect(fs.existsSync(markerBacktick)).toBe(false);
        expect(JSON.parse(copiedOutput)).toEqual(expected);
      } finally {
        fs.rmSync(scriptPath, { force: true });
        fs.rmSync(marker, { force: true });
        fs.rmSync(markerBacktick, { force: true });
      }
    },
  );

  it('keeps KEY and unquoted HEX injection harmless in execFile and copied command', async () => {
    const scriptPath = `${tempMarker('argv')}.js`;
    const marker = tempMarker('key_copy');
    const redisKey = `poc:key$(touch ${marker})`;
    const content = Buffer.from('hi');
    const hexStr = content.toString('hex');
    fs.writeFileSync(
      scriptPath,
      'process.stdout.write(JSON.stringify(process.argv.slice(2)));',
    );
    const wrapper = createVm({
      formatter: {
        name: 'test',
        command: process.execPath,
        params: `"${scriptPath}" --key="{KEY}" --hex {HEX}`,
      },
      content,
      redisKey: Buffer.from(redisKey),
    });

    try {
      await waitFor(() => wrapper.vm.execResult !== '');

      const expected = [`--key=${redisKey}`, '--hex', hexStr];
      expect(fs.existsSync(marker)).toBe(false);
      expect(childProcess.exec).not.toHaveBeenCalled();
      expect(childProcess.execFile).toHaveBeenCalledWith(
        process.execPath,
        [scriptPath, ...expected],
        expect.any(Function),
      );
      expect(JSON.parse(wrapper.vm.execResult)).toEqual(expected);

      const { fullCommand } = wrapper.vm;
      expect(fullCommand).toContain(`"--key=poc:key\\$(touch ${marker})"`);
      expect(fullCommand).toContain(`"--hex" "${hexStr}"`);

      const copiedOutput = actualChildProcess
        .execSync(fullCommand, { encoding: 'utf8' })
        .trim();
      expect(fs.existsSync(marker)).toBe(false);
      expect(JSON.parse(copiedOutput)).toEqual(expected);
    } finally {
      fs.rmSync(scriptPath, { force: true });
      fs.rmSync(marker, { force: true });
    }
  });

  it('escapes ! and quotes in fullCommand displayed args', async () => {
    const wrapper = createVm({
      formatter: { name: 'test', command: '/bin/echo', params: '--value "{VALUE}"' },
      content: Buffer.from('danger!! $HOME "q" \\'),
      redisKey: Buffer.from('poc:escape'),
    });

    await waitFor(() => wrapper.vm.execResult !== '');

    const { fullCommand } = wrapper.vm;
    expect(fullCommand).toContain('danger\\!\\!');
    expect(fullCommand).toContain('\\$HOME');
    expect(fullCommand).toContain('\\"q\\"');
    expect(fullCommand).toContain('\\\\');
  });
});
