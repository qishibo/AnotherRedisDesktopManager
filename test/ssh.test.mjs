import { afterEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { getEventListeners, once } from 'node:events';
import net from 'node:net';
import tls from 'node:tls';
import ssh2 from 'ssh2';
import { connectSSH, getSSHClientOptions, getSSHConnector, testSSH } from '../src/connectionOptions.js';

const ssh = { host: '127.0.0.1', username: 'test', password: 'example' };
let server;

afterEach(() => {
  if (server) {
    server.close();
    server = null;
  }
});

async function listen() {
  server.listen(0, ssh.host);
  await once(server, 'listening');
  return server.address().port;
}

test('SSH login tests authenticate without forwarding and close on success and failure', async () => {
  let forwards = 0;
  server = new ssh2.Server({
    hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private],
  }, (client) => {
    client.on('authentication', (ctx) => {
      if (ctx.method === 'password' && ctx.username === ssh.username && ctx.password === ssh.password) {
        ctx.accept();
      } else {
        ctx.reject();
      }
    });
    client.on('tcpip', (accept, reject) => { forwards += 1; reject(); });
    client.on('close', () => server.emit('session-closed'));
  });
  const port = await listen();
  const config = getSSHClientOptions({ ...ssh, port, timeout: 2 });
  const { signal } = new AbortController();
  const closed = once(server, 'session-closed');
  await testSSH(config, signal);
  await closed;
  const failed = once(server, 'session-closed');
  await assert.rejects(testSSH({ ...config, password: 'wrong' }, signal), /authentication/i);
  await failed;
  assert.equal(forwards, 0);
});

test('an already cancelled SSH test never starts a connection', async (t) => {
  const controller = new AbortController();
  controller.abort();
  const connect = t.mock.method(ssh2.Client.prototype, 'connect', assert.fail);
  await assert.rejects(testSSH(ssh, controller.signal), /cancelled/);
  assert.equal(connect.mock.callCount(), 0);
});

test('cancelling before connect returns stops the SSH handshake', async (t) => {
  server = net.createServer(socket => socket.resume());
  const port = await listen();
  const controller = new AbortController();
  const { connect } = ssh2.Client.prototype;
  t.mock.method(ssh2.Client.prototype, 'connect', function start(config) {
    connect.call(this, config);
    controller.abort();
  });
  const pending = testSSH({ ...ssh, port, readyTimeout: 500 }, controller.signal);
  await assert.rejects(pending, /connection closed|connection lost before handshake/i);
});

test('a synchronous SSH configuration error removes the abort listener', async () => {
  const { signal } = new AbortController();
  const pending = testSSH({ ...ssh, privateKey: 'invalid key' }, signal);
  await assert.rejects(pending, /cannot parse privateKey/i);
  assert.equal(getEventListeners(signal, 'abort').length, 0);
});

test('a stalled SSH handshake can be cancelled or time out', async () => {
  server = net.createServer(socket => socket.resume());
  const port = await listen();
  const config = getSSHClientOptions({ ...ssh, port });
  const controller = new AbortController();
  const started = once(server, 'connection');
  const pending = testSSH(config, controller.signal);
  await started;
  controller.abort();
  await assert.rejects(pending);
  await assert.rejects(testSSH({ ...config, readyTimeout: 100 }, new AbortController().signal), /timed out/i);
});

test('cancelling discovery closes an authenticated SSH session with a pending channel', async () => {
  server = new ssh2.Server({
    hostKeys: [ssh2.utils.generateKeyPairSync('ed25519').private],
  }, (client) => {
    client.on('authentication', ctx => ctx.accept());
    client.on('tcpip', () => server.emit('forwarding'));
    client.on('close', () => server.emit('session-closed'));
  });
  const port = await listen();
  const controller = new AbortController();
  const client = await connectSSH({ ...ssh, port }, controller.signal);
  const Connector = getSSHConnector(client);
  const pending = new Connector({ host: 'cluster.test', port: 6379 }).connect();
  await once(server, 'forwarding');
  const closed = once(server, 'session-closed');
  controller.abort();
  await assert.rejects(pending);
  await closed;
});

test('TLS uses each forwarded node hostname unless a server name is configured', async () => {
  const names = [];
  server = tls.createServer({
    SNICallback(name, done) {
      names.push(name);
      done(new Error('Stop after reading the server name'));
    },
  });
  const localPort = await listen();
  const Connector = getSSHConnector({
    forwardOut(src, srcPort, host, port, done) {
      done(null, net.connect(localPort, ssh.host));
    },
  });
  for (const [host, servername] of [['sentinel.test'], ['master.test'], ['10.0.0.1', 'redis.test']]) {
    const options = { host, port: 6379, tls: { rejectUnauthorized: true, servername } };
    await assert.rejects(new Connector(options).connect());
  }
  assert.deepEqual(names, ['sentinel.test', 'master.test', 'redis.test']);
});

test('the Redis deadline covers both SSH forwarding and the TLS handshake', async () => {
  server = net.createServer(socket => socket.resume());
  const port = await listen();
  let late;
  const Connector = getSSHConnector({
    forwardOut(src, srcPort, host, dstPort, done) {
      if (host === 'slow.test') {
        late = done;
      } else {
        done(null, net.connect(port, ssh.host));
      }
    },
  });
  const opts = { connectTimeout: 80, port: 6379 };
  await assert.rejects(new Connector({ ...opts, host: 'slow.test' }).connect(), /timed out/i);
  const socket = new net.Socket();
  late(null, socket);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(socket.destroyed, true);
  const secure = new Connector({ ...opts, host: 'tls.test', tls: { rejectUnauthorized: true } });
  await assert.rejects(secure.connect(), /timed out/i);
  assert.equal(secure.stream.destroyed, true);
});
