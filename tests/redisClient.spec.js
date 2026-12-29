import fs from 'fs';
import os from 'os';
import path from 'path';
import Redis from 'ioredis';
import vue from '@/main.js';
import { remote } from 'electron';
import { createTunnel } from 'tunnel-ssh';
import redisClient from '@/redisClient';

jest.mock('ioredis', () => {
  const instances = [];
  const clusterCalls = [];
  const transformers = {};
  const originalSendCommand = jest.fn(() => Promise.resolve('OK'));

  class MockRedis {
    constructor(options) {
      this.options = options;
      this.handlers = {};
      this.on = jest.fn((event, handler) => {
        this.handlers[event] = handler;
        return this;
      });
      this.call = jest.fn();
      instances.push(this);
    }
  }

  MockRedis.prototype.sendCommand = originalSendCommand;
  MockRedis.Cluster = jest.fn((nodes, options) => {
    const cluster = {
      nodes,
      options,
      on: jest.fn(),
    };
    clusterCalls.push({ nodes, options });
    return cluster;
  });
  MockRedis.Command = {
    setReplyTransformer: jest.fn((name, fn) => {
      transformers[name] = fn;
    }),
    transformers,
  };
  MockRedis.instances = instances;
  MockRedis.clusterCalls = clusterCalls;
  MockRedis.originalSendCommand = originalSendCommand;

  return { __esModule: true, default: MockRedis };
});

jest.mock('@/main.js', () => ({
  __esModule: true,
  default: {
    $bus: { $emit: jest.fn() },
    $message: { error: jest.fn() },
    $t: jest.fn(key => key),
  },
}));

jest.mock('electron', () => ({
  remote: {
    app: {
      startAccessingSecurityScopedResource: jest.fn(() => jest.fn()),
    },
  },
}));

jest.mock('tunnel-ssh', () => ({
  createTunnel: jest.fn(),
}));

beforeEach(() => {
  jest.clearAllMocks();
  Redis.instances.length = 0;
  Redis.clusterCalls.length = 0;
  Redis.originalSendCommand.mockImplementation(() => Promise.resolve('OK'));
});

describe('redisClient top-level setup', () => {
  it('registers the hgetall reply transformer', () => {
    expect(Redis.Command.transformers.hgetall).toEqual(expect.any(Function));
    const transform = Redis.Command.transformers.hgetall;
    expect(transform(['a', '1', 'b', '2'])).toEqual([['a', '1'], ['b', '2']]);
    expect(transform([])).toEqual([]);
  });
});

describe('redisClient.sendCommand wrapper', () => {
  it('rejects write commands in readonly mode', () => {
    const command = { name: 'SET', reject: jest.fn(), promise: 'promise' };
    const client = {
      options: { connectionReadOnly: true, connectionName: 'conn' },
      withoutLogging: false,
    };

    const result = Redis.prototype.sendCommand.call(client, command);

    expect(result).toBe('promise');
    expect(command.reject).toHaveBeenCalledTimes(1);
    expect(command.reject.mock.calls[0][0].message)
      .toBe('You are in readonly mode! Unable to execute write command!');
    expect(Redis.originalSendCommand).not.toHaveBeenCalled();
    expect(vue.$bus.$emit).not.toHaveBeenCalled();
  });

  it('allows read commands and emits commandLog in readonly mode', async () => {
    const command = { name: 'GET' };
    const client = {
      options: { connectionReadOnly: true, connectionName: 'conn' },
      withoutLogging: false,
    };

    const result = Redis.prototype.sendCommand.call(client, command);
    await expect(result).resolves.toBe('OK');

    expect(Redis.originalSendCommand).toHaveBeenCalledWith(command);
    expect(vue.$bus.$emit).toHaveBeenCalledWith('commandLog', expect.objectContaining({
      connectionName: 'conn',
      command,
      cost: expect.any(Number),
      time: expect.any(Date),
    }));
  });

  it('skips logging and resets withoutLogging flag', async () => {
    const command = { name: 'GET' };
    const client = {
      options: { connectionName: 'conn' },
      withoutLogging: true,
    };

    const result = Redis.prototype.sendCommand.call(client, command);
    await expect(result).resolves.toBe('OK');

    expect(client.withoutLogging).toBe(false);
    expect(Redis.originalSendCommand).toHaveBeenCalledWith(command);
    expect(vue.$bus.$emit).not.toHaveBeenCalled();
  });
});

describe('redisClient.createConnection', () => {
  it('creates a standalone client and resolves it as a promise', async () => {
    const promise = redisClient.createConnection('127.0.0.1', 6379, 'pw', {
      connectionName: 'conn',
      db: 2,
      username: 'user',
    });

    const client = await promise;
    expect(client).toBe(Redis.instances[0]);
    expect(client.options).toMatchObject({
      host: '127.0.0.1',
      port: 6379,
      password: 'pw',
      connectionName: 'conn',
      db: 2,
      username: 'user',
      stringNumbers: true,
    });
  });

  it('returns a client directly when promise is false', () => {
    const client = redisClient.createConnection('h', 6379, '', {}, false);
    expect(client).toBe(Redis.instances[0]);
  });

  it('removes db when removeDb is true', () => {
    const client = redisClient.createConnection('h', 6379, '', { db: 3 }, false, false, true);
    expect(client.options.db).toBeUndefined();
  });

  it('forces standalone even when cluster config is present', () => {
    const client = redisClient.createConnection('h', 6379, '', { cluster: true }, false, true);
    expect(Redis.clusterCalls).toHaveLength(0);
    expect(client).toBe(Redis.instances[0]);
  });

  it('creates a sentinel client with sentinel options', () => {
    const client = redisClient.createConnection('h', 26379, 'auth', {
      connectionName: 'sentinel',
      sentinelOptions: {
        masterName: 'mymaster',
        nodePassword: 'nodepass',
      },
    }, false);

    expect(client.options).toMatchObject({
      sentinels: [{ host: 'h', port: 26379 }],
      sentinelPassword: 'auth',
      password: 'nodepass',
      name: 'mymaster',
      connectionName: 'sentinel',
    });
  });

  it('creates a cluster client with natMap', () => {
    const natMap = { '10.0.0.1:7000': { host: '127.0.0.1', port: 1000 } };
    const client = redisClient.createConnection('h', 7000, 'auth', {
      cluster: true,
      connectionName: 'cluster',
      natMap,
    }, false);

    expect(Redis.clusterCalls).toHaveLength(1);
    expect(Redis.clusterCalls[0].nodes).toEqual([{ port: 7000, host: 'h' }]);
    expect(Redis.clusterCalls[0].options).toMatchObject({
      connectionName: 'cluster',
      enableReadyCheck: false,
      slotsRefreshTimeout: 30000,
      natMap,
    });
    expect(client).toBe(Redis.Cluster.mock.results[0].value);
  });
});

describe('redisClient option builders', () => {
  it('getRedisOptions builds standalone options', () => {
    const sslOptions = { ca: '/ca.pem' };
    const tlsSpy = jest.spyOn(redisClient, 'getTLSOptions').mockReturnValue({ ca: 'ca' });

    const options = redisClient.getRedisOptions('127.0.0.1', 6379, 'pw', {
      connectionName: 'conn',
      db: 2,
      username: 'user',
      connectionReadOnly: true,
      sslOptions,
    });

    expect(options).toMatchObject({
      host: '127.0.0.1',
      port: 6379,
      family: 0,
      connectTimeout: 30000,
      enableReadyCheck: false,
      connectionName: 'conn',
      password: 'pw',
      db: 2,
      username: 'user',
      tls: { ca: 'ca' },
      connectionReadOnly: true,
      stringNumbers: true,
    });
    expect(tlsSpy).toHaveBeenCalledWith(sslOptions);
    expect(options.retryStrategy(2)).toBe(400);

    tlsSpy.mockRestore();
  });

  it('getRedisOptions applies defaults for empty config', () => {
    const options = redisClient.getRedisOptions('h', 1, '', {});

    expect(options.connectionName).toBeNull();
    expect(options.db).toBeUndefined();
    expect(options.username).toBeUndefined();
    expect(options.tls).toBeUndefined();
    expect(options.connectionReadOnly).toBeUndefined();
  });

  it('getSentinelOptions builds sentinel options', () => {
    const options = redisClient.getSentinelOptions('127.0.0.1', 26379, 'sentpass', {
      connectionName: 'sentinel',
      db: 3,
      username: 'user',
      sentinelOptions: {
        nodePassword: 'nodepass',
        masterName: 'mymaster',
      },
    });

    expect(options).toMatchObject({
      sentinels: [{ host: '127.0.0.1', port: 26379 }],
      sentinelPassword: 'sentpass',
      password: 'nodepass',
      name: 'mymaster',
      connectTimeout: 30000,
      enableReadyCheck: false,
      connectionName: 'sentinel',
      db: 3,
      username: 'user',
    });
    expect(typeof options.retryStrategy).toBe('function');
  });

  it('getClusterOptions builds cluster options and defaults natMap', () => {
    const redisOptions = { connectionName: 'conn' };
    expect(redisClient.getClusterOptions(redisOptions)).toEqual({
      connectionName: 'conn',
      enableReadyCheck: false,
      slotsRefreshTimeout: 30000,
      redisOptions,
      natMap: {},
    });

    const natMap = { '10.0.0.1:7000': { host: '127.0.0.1', port: 1000 } };
    expect(redisClient.getClusterOptions(redisOptions, natMap).natMap).toEqual(natMap);
  });
});

describe('redisClient SSH helpers', () => {
  it('getSSHAuthType prefers explicit value then legacy fields', () => {
    expect(redisClient.getSSHAuthType({ authType: 'password', privatekey: 'key' })).toBe('password');
    expect(redisClient.getSSHAuthType({ privatekey: 'key', password: 'pw' })).toBe('privatekey');
    expect(redisClient.getSSHAuthType({ password: 'pw', agentPath: '/agent' })).toBe('password');
    expect(redisClient.getSSHAuthType({ agentPath: '/agent' })).toBe('agent');
    expect(redisClient.getSSHAuthType({})).toBe('privatekey');
  });

  it('getSSHAgentPath checks option, env and platform', () => {
    const oldSock = process.env.SSH_AUTH_SOCK;
    try {
      expect(redisClient.getSSHAgentPath({ agentPath: '/custom' })).toBe('/custom');

      process.env.SSH_AUTH_SOCK = '/tmp/ssh.sock';
      expect(redisClient.getSSHAgentPath({})).toBe('/tmp/ssh.sock');

      delete process.env.SSH_AUTH_SOCK;
      const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
      Object.defineProperty(process, 'platform', { value: 'win32' });
      expect(redisClient.getSSHAgentPath({})).toBe('pageant');
      Object.defineProperty(process, 'platform', descriptor);
    } finally {
      if (oldSock === undefined) {
        delete process.env.SSH_AUTH_SOCK;
      } else {
        process.env.SSH_AUTH_SOCK = oldSock;
      }
      const descriptor = Object.getOwnPropertyDescriptor(process, 'platform');
      if (descriptor) {
        Object.defineProperty(process, 'platform', descriptor);
      }
    }
  });

  it('getSSHOptions builds password auth options', () => {
    const options = redisClient.getSSHOptions({
      host: 'ssh.example',
      port: 22,
      username: 'user',
      password: 'pw',
      timeout: 5,
    }, 'redis.example', 6379);

    expect(options).toEqual({
      tunnelOptions: { autoClose: false },
      serverOptions: {},
      sshOptions: {
        host: 'ssh.example',
        port: 22,
        username: 'user',
        readyTimeout: 5000,
        keepaliveInterval: 10000,
        password: 'pw',
      },
      forwardOptions: {
        dstAddr: 'redis.example',
        dstPort: 6379,
      },
    });
  });

  it('getSSHOptions uses default timeout and privatekey auth', () => {
    const spy = jest.spyOn(redisClient, 'getFileContent').mockReturnValue(Buffer.from('KEY'));
    const options = redisClient.getSSHOptions({
      host: 'ssh',
      port: 22,
      username: 'user',
      privatekey: '/key',
      privatekeybookmark: 'bookmark',
      passphrase: 'phrase',
    }, 'redis', 6379);

    expect(spy).toHaveBeenCalledWith('/key', 'bookmark');
    expect(options.sshOptions.readyTimeout).toBe(30000);
    expect(options.sshOptions.privateKey).toEqual(Buffer.from('KEY'));
    expect(options.sshOptions.passphrase).toBe('phrase');
    spy.mockRestore();
  });

  it('getSSHOptions supports agent auth and rejects missing agent path', () => {
    const oldSock = process.env.SSH_AUTH_SOCK;
    delete process.env.SSH_AUTH_SOCK;
    try {
      const options = redisClient.getSSHOptions({
        host: 'ssh',
        port: 22,
        username: 'user',
        authType: 'agent',
        agentPath: '/agent.sock',
        timeout: 0,
      }, 'redis', 6379);
      expect(options.sshOptions.agent).toBe('/agent.sock');
      expect(options.sshOptions.readyTimeout).toBe(30000);

      expect(() => redisClient.getSSHOptions({
        host: 'ssh',
        port: 22,
        username: 'user',
        authType: 'agent',
      }, 'redis', 6379)).toThrow('Please configure agent path or set env SSH_AUTH_SOCK');
    } finally {
      if (oldSock === undefined) {
        delete process.env.SSH_AUTH_SOCK;
      } else {
        process.env.SSH_AUTH_SOCK = oldSock;
      }
    }
  });

  it('getClusterNodes parses master and replica nodes', () => {
    const nodes = [
      'abc 127.0.0.1:7000@17000 master - 0 0 1 connected 0-5460',
      'def 127.0.0.1:7001@17001 slave abc 0 0 2 connected',
      'ghi 127.0.0.1:7002@17002 master,fail - 0 0 3 disconnected',
    ].join('\n');

    expect(redisClient.getClusterNodes(nodes)).toEqual([
      { host: '127.0.0.1', port: '7000' },
      { host: '127.0.0.1', port: '7002' },
    ]);
    expect(redisClient.getClusterNodes(nodes, 'slave')).toEqual([
      { host: '127.0.0.1', port: '7001' },
    ]);
    expect(redisClient.getClusterNodes('')).toEqual([]);
  });

  it('initNatMap maps destination addresses to local tunnel addresses', () => {
    const tunnels = [{
      localHost: '127.0.0.1',
      localPort: 10001,
      dstHost: '10.0.0.1',
      dstPort: 7000,
    }];
    expect(redisClient.initNatMap(tunnels)).toEqual({
      '10.0.0.1:7000': { host: '127.0.0.1', port: 10001 },
    });
  });

  it('createClusterSSHTunnels creates one tunnel per node', async () => {
    createTunnel
      .mockResolvedValueOnce([{ address: () => ({ address: '127.0.0.1', port: 10001 }) }, {}])
      .mockResolvedValueOnce([{ address: () => ({ address: '127.0.0.1', port: 10002 }) }, {}]);
    const sshConfig = redisClient.getSSHOptions({
      host: 'ssh',
      port: 22,
      username: 'user',
      password: 'pw',
    }, 'redis', 6379);

    const tunnels = await redisClient.createClusterSSHTunnels(sshConfig, [
      { host: '10.0.0.1', port: 7000 },
      { host: '10.0.0.2', port: 7001 },
    ]);

    expect(tunnels).toEqual([
      {
        localHost: '127.0.0.1',
        localPort: 10001,
        dstHost: '10.0.0.1',
        dstPort: 7000,
      },
      {
        localHost: '127.0.0.1',
        localPort: 10002,
        dstHost: '10.0.0.2',
        dstPort: 7001,
      },
    ]);
    expect(createTunnel).toHaveBeenCalledTimes(2);
    expect(createTunnel.mock.calls[0][3].dstHost).toBe('10.0.0.1');
    expect(createTunnel.mock.calls[1][3].dstHost).toBe('10.0.0.2');
  });

  it('createSSHConnection rejects when SSH options are invalid', async () => {
    const oldSock = process.env.SSH_AUTH_SOCK;
    delete process.env.SSH_AUTH_SOCK;
    try {
      await expect(redisClient.createSSHConnection({
        host: 'ssh',
        port: 22,
        username: 'user',
        authType: 'agent',
      }, 'redis', 6379, 'auth', {})).rejects
        .toThrow('Please configure agent path or set env SSH_AUTH_SOCK');
    } finally {
      if (oldSock === undefined) {
        delete process.env.SSH_AUTH_SOCK;
      } else {
        process.env.SSH_AUTH_SOCK = oldSock;
      }
    }
  });

  it('createSSHConnection resolves a standalone client through the tunnel', async () => {
    createTunnel.mockResolvedValueOnce([
      { address: () => ({ address: '127.0.0.1', port: 12345 }) },
      {},
    ]);

    const client = await redisClient.createSSHConnection({
      host: 'ssh',
      port: 22,
      username: 'user',
      password: 'pw',
    }, 'redis.example', 6379, 'redispass', { connectionName: 'sshconn' });

    expect(createTunnel).toHaveBeenCalledTimes(1);
    expect(client).toBe(Redis.instances[0]);
    expect(client.options).toMatchObject({
      host: '127.0.0.1',
      port: 12345,
      password: 'redispass',
      connectionName: 'sshconn',
    });
  });
});

describe('redisClient TLS and file helpers', () => {
  it('getTLSOptions enables certificate and hostname verification when CA is configured', () => {
    const spy = jest.spyOn(redisClient, 'getFileContent')
      .mockImplementation((file, bookmark) => `${file}:${bookmark}`);

    const options = redisClient.getTLSOptions({
      ca: 'ca.pem',
      cabookmark: 'b-ca',
      key: 'key.pem',
      keybookmark: 'b-key',
      cert: 'cert.pem',
      certbookmark: 'b-cert',
      servername: 'redis.local',
    });

    expect(spy).toHaveBeenCalledWith('ca.pem', 'b-ca');
    expect(spy).toHaveBeenCalledWith('key.pem', 'b-key');
    expect(spy).toHaveBeenCalledWith('cert.pem', 'b-cert');
    expect(options).toMatchObject({
      ca: 'ca.pem:b-ca',
      key: 'key.pem:b-key',
      cert: 'cert.pem:b-cert',
      servername: 'redis.local',
      rejectUnauthorized: true,
    });
    expect(options.checkServerIdentity).toEqual(expect.any(Function));
    const hostnameError = options.checkServerIdentity('redis.victim.example', {
      subject: { CN: 'evil.attacker.test' },
    });
    expect(hostnameError).toBeTruthy();
    expect(hostnameError.code).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    spy.mockRestore();
  });

  it('getTLSOptions skips certificate verification when no CA is configured', () => {
    const spy = jest.spyOn(redisClient, 'getFileContent').mockReturnValue(undefined);

    const options = redisClient.getTLSOptions({
      servername: 'redis.local',
    });

    expect(options).toMatchObject({
      ca: undefined,
      servername: 'redis.local',
      rejectUnauthorized: false,
    });
    expect(options.checkServerIdentity('redis.victim.example', {})).toBeUndefined();
    spy.mockRestore();
  });

  it('getTLSOptions keeps verification enabled when CA is configured but unreadable', () => {
    const spy = jest.spyOn(redisClient, 'getFileContent').mockReturnValue(undefined);

    const options = redisClient.getTLSOptions({ ca: 'missing-ca.pem' });

    expect(options).toMatchObject({
      ca: undefined,
      rejectUnauthorized: true,
    });
    expect(options.checkServerIdentity).toEqual(expect.any(Function));
    const hostnameError = options.checkServerIdentity('redis.victim.example', {
      subject: { CN: 'evil.attacker.test' },
    });
    expect(hostnameError).toBeTruthy();
    expect(hostnameError.code).toBe('ERR_TLS_CERT_ALTNAME_INVALID');
    spy.mockRestore();
  });

  it('getFileContent reads files and closes security scoped bookmark', () => {
    const file = path.join(os.tmpdir(), `ardm_tls_${process.pid}_${Date.now()}.pem`);
    const close = jest.fn();
    remote.app.startAccessingSecurityScopedResource.mockReturnValueOnce(close);
    fs.writeFileSync(file, 'CERT');

    try {
      expect(redisClient.getFileContent(file, 'bookmark-id')).toEqual(Buffer.from('CERT'));
      expect(remote.app.startAccessingSecurityScopedResource).toHaveBeenCalledWith('bookmark-id');
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });

  it('getFileContent returns undefined for empty path', () => {
    expect(redisClient.getFileContent('')).toBeUndefined();
    expect(redisClient.getFileContent(null)).toBeUndefined();
  });

  it('getFileContent alerts and emits closeConnection on read failure', () => {
    const oldAlert = global.alert;
    global.alert = jest.fn();
    try {
      expect(redisClient.getFileContent(path.join(os.tmpdir(), 'ardm_missing_cert_file'))).toBeUndefined();
      expect(global.alert).toHaveBeenCalledWith(expect.stringContaining('message.key_no_permission'));
      expect(vue.$bus.$emit).toHaveBeenCalledWith('closeConnection');
    } finally {
      global.alert = oldAlert;
    }
  });

  it('getFileContent closes the bookmark even when reading fails', () => {
    const oldAlert = global.alert;
    global.alert = jest.fn();
    const close = jest.fn();
    remote.app.startAccessingSecurityScopedResource.mockReturnValueOnce(close);
    try {
      expect(redisClient.getFileContent(
        path.join(os.tmpdir(), 'ardm_missing_cert_file_with_bookmark'),
        'bookmark-id',
      )).toBeUndefined();
      expect(close).toHaveBeenCalledTimes(1);
      expect(global.alert).toHaveBeenCalledWith(expect.stringContaining('message.key_no_permission'));
      expect(vue.$bus.$emit).toHaveBeenCalledWith('closeConnection');
    } finally {
      global.alert = oldAlert;
    }
  });

  it('getFileContent ignores errors thrown while closing the bookmark', () => {
    const file = path.join(os.tmpdir(), `ardm_tls_close_${process.pid}_${Date.now()}.pem`);
    const close = jest.fn(() => {
      throw new Error('close failed');
    });
    remote.app.startAccessingSecurityScopedResource.mockReturnValueOnce(close);
    fs.writeFileSync(file, 'CERT');

    try {
      expect(redisClient.getFileContent(file, 'bookmark-id')).toEqual(Buffer.from('CERT'));
      expect(close).toHaveBeenCalledTimes(1);
    } finally {
      fs.rmSync(file, { force: true });
    }
  });
});

describe('redisClient.retryStragety', () => {
  it('backs off exponentially and stops after max retries', () => {
    expect(redisClient.retryStragety(0, {})).toBe(0);
    expect(redisClient.retryStragety(1, {})).toBe(200);
    expect(redisClient.retryStragety(2, {})).toBe(400);
    expect(redisClient.retryStragety(3, {})).toBe(false);
    expect(redisClient.retryStragety(4, {})).toBe(false);
    expect(vue.$message.error).toHaveBeenCalledWith(
      'Too Many Attempts To Reconnect. Please Check The Server Status!',
    );
    expect(vue.$bus.$emit).toHaveBeenCalledWith('closeConnection');
  });
});
