import { beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import Redis from 'ioredis';
import redisClient from '../src/redisClient';
import storage from '../src/storage.js';
import {
  createOptions, activeSSHOptions, getSSHClientOptions, invalidSSHField,
} from '../src/connectionOptions.js';

beforeEach(() => {
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem(key) { return this[key] || null; },
      setItem(key, value) { this[key] = value; },
      removeItem(key) { delete this[key]; },
    },
  });
});

const ssh = {
  host: '127.0.0.1', port: 22, username: 'test', password: 'example',
};
const ssl = { ca: 'ca.pem', cabookmark: 'ca-bookmark', servername: 'redis.test', verifyServer: true };

test('Redis node TLS does not enable TLS on the Sentinel discovery port', async (t) => {
  t.mock.method(Redis.prototype, 'connect', async () => {});
  const client = await redisClient.connect({
    host: 'sentinel.test',
    port: 26379,
    sentinelOptions: { masterName: 'main' },
    sslOptions: { servername: 'redis.test', verifyServer: true },
  });
  assert.equal(client.options.sentinelTLS, undefined);
  assert.equal(client.options.enableTLSForSentinelMode, true);
  assert.equal(client.options.tls.rejectUnauthorized, true);
});

test('two connections follow the same SSH profile, with independent TLS settings', () => {
  const login = storage.saveConnectionProfile({ type: 'ssh', name: ' jump ', options: ssh });
  const cert = storage.saveConnectionProfile({ type: 'ssl', name: 'jump', options: ssl });
  assert.equal(login.name, 'jump');
  assert.equal(storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh }), null);
  storage.addConnection({ name: 'one', sshProfileId: login.id, sslProfileId: cert.id });
  storage.addConnection({ name: 'two', sshProfileId: login.id });
  assert.equal(storage.getProfileConnections(login).length, 2);
  assert.equal(storage.deleteConnectionProfile(login), false);
  const [one, two] = storage.getConnections(true);
  assert.equal(storage.resolveConnectionProfiles(two).sslOptions, undefined);
  assert.deepEqual(storage.resolveConnectionProfiles(one).sslOptions, ssl);
  const next = { ...ssh, port: 2222 };
  storage.saveConnectionProfile({ ...login, name: 'renamed', options: next });
  for (const item of [one, two]) {
    assert.deepEqual(storage.resolveConnectionProfiles(item).sshOptions, next);
    assert.equal(item.sshOptions, undefined);
    storage.deleteConnection(item);
  }
  assert.equal(storage.deleteConnectionProfile(login), true);
  assert.throws(() => storage.resolveConnectionProfiles(one), /SSH/);
});

test('export includes referenced profiles only and import preserves sharing and file bookmarks', () => {
  const cert = storage.saveConnectionProfile({ type: 'ssl', name: 'TLS', options: ssl });
  storage.saveConnectionProfile({ type: 'ssh', name: 'unused', options: ssh });
  storage.addConnection({ name: 'one', sslProfileId: cert.id });
  storage.addConnection({ name: 'two', sslProfileId: cert.id });
  const bundle = storage.exportConnectionsBundle();
  assert.deepEqual(bundle.profiles, [cert]);
  assert.equal(JSON.stringify(bundle).includes(ssh.password), false);
  localStorage.removeItem('connectionProfiles');
  storage.importConnectionsBundle(bundle);
  assert.equal(storage.getProfileConnections(cert).length, 2);
  assert.deepEqual(storage.resolveConnectionProfiles(storage.getConnections(true)[0]).sslOptions, ssl);
  assert.throws(() => storage.importConnectionsBundle({ ...bundle, profiles: [] }), /SSL/);
  assert.equal(storage.getProfileConnections(cert).length, 2);
});

test('older clients get inline SSH and TLS, while newer clients keep only references', () => {
  const jump = storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh });
  const cert = storage.saveConnectionProfile({ type: 'ssl', name: 'TLS', options: ssl });
  storage.addConnection({ name: 'one', sshProfileId: jump.id, sslProfileId: cert.id });
  const bundle = storage.exportConnectionsBundle();
  const [exported] = bundle.connections;
  assert.deepEqual(exported.sshOptions, ssh);
  assert.deepEqual(exported.sslOptions, ssl);
  storage.importConnectionsBundle(bundle);
  const [saved] = storage.getConnections(true);
  assert.equal(saved.sshOptions, undefined);
  assert.equal(saved.sslOptions, undefined);
  assert.deepEqual(storage.resolveConnectionProfiles(saved).sshOptions, ssh);
  assert.deepEqual(storage.resolveConnectionProfiles(saved).sslOptions, ssl);
});

test('changing a shared password updates only its links and keeps them out of legacy storage', () => {
  const login = storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh });
  storage.addConnection({ name: 'local', sshOptions: ssh });
  storage.addConnection({ name: 'first', sshProfileId: login.id });
  storage.addConnection({ name: 'second', sshProfileId: login.id });
  const connections = storage.getConnections(true);
  storage.saveConnectionProfile({ ...login, options: { ...ssh, password: 'changed' } });
  const passwords = connections.map(item => storage.resolveConnectionProfiles(item).sshOptions.password);
  assert.deepEqual(passwords, [ssh.password, 'changed', 'changed']);
  assert.deepEqual(Object.values(JSON.parse(localStorage.connections)).map(c => c.name), ['local']);
  assert.equal(localStorage.profileConnections.includes('changed'), false);
});

test('migrate previous profile references before an older version can open them directly', () => {
  localStorage.connections = JSON.stringify({
    a: { key: 'a', name: 'jump', sshProfileId: 's' },
    b: { key: 'b', name: 'tls', sslProfileId: 't' },
    c: { key: 'c', name: 'ordinary' },
  });
  assert.equal(storage.getConnections(true).length, 3);
  assert.deepEqual(Object.keys(JSON.parse(localStorage.connections)), ['c']);
  assert.deepEqual(Object.keys(JSON.parse(localStorage.profileConnections)), ['a', 'b']);
  storage.deleteConnection(storage.getConnections().a);
  assert.equal(storage.getConnections().a, undefined);
});

test('upgrading after a legacy import keeps valid inline settings and blocks incomplete TLS', () => {
  const snapshot = {
    name: 'one', sshProfileId: 's', sshOptions: ssh, sslProfileId: 't', sslOptions: ssl,
  };
  for (const store of ['connections', 'profileConnections']) {
    localStorage.connections = '{}';
    localStorage.profileConnections = '{}';
    localStorage[store] = JSON.stringify({
      a: { ...snapshot, key: 'a' },
      b: { ...snapshot, key: 'b', name: 'broken', sslOptions: {} },
    });
    const { a, b } = storage.getConnections();
    assert.deepEqual(a, { name: 'one', key: 'a', sshOptions: ssh, sslOptions: ssl });
    assert.throws(() => storage.resolveConnectionProfiles(b), /SSL/);
    assert.deepEqual(Object.keys(JSON.parse(localStorage.connections)), ['a']);
    assert.deepEqual(storage.getConnections(), { a, b });
  }
});

test('reimport on an older client does not duplicate links or merge different targets', () => {
  const login = storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh });
  storage.addConnection({ name: 'one', host: 'redis.test', sshProfileId: login.id });
  const [snapshot] = storage.exportConnectionsBundle().connections;
  const copy = { ...snapshot, key: 'copy', order: 9, groupId: null };
  localStorage.connections = JSON.stringify({ copy });
  const [original] = storage.getConnections(true);
  assert.equal(original.key, snapshot.key);
  assert.equal(original.sshOptions, undefined);
  assert.equal(storage.getProfileConnections(login).length, 1);

  localStorage.connections = JSON.stringify({ copy: { ...copy, host: 'other.test' } });
  const list = storage.getConnections(true);
  assert.deepEqual(list.map(item => item.host), ['redis.test', 'other.test']);
  assert.notEqual(list[0].name, list[1].name);
  assert.equal(storage.getProfileConnections(login).length, 2);
});

test('legacy snapshots with reused IDs keep changed SSH and TLS settings', () => {
  const login = storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh });
  const cert = storage.saveConnectionProfile({
    type: 'ssl', name: 'TLS', options: { ...ssl, verifyServer: false },
  });
  storage.addConnection({ name: 'one', sshProfileId: login.id, sslProfileId: cert.id });
  const [snapshot] = storage.exportConnectionsBundle().connections;
  const changed = { ...ssh, host: 'new.test', password: 'changed' };
  localStorage.connections = JSON.stringify({
    copy: { ...snapshot, key: 'copy', sshOptions: changed, sslOptions: ssl },
  });

  const connections = storage.getConnections();
  const original = connections[snapshot.key];
  assert.notEqual(connections.copy.name, original.name);
  assert.equal(connections.copy.sshProfileId, undefined);
  assert.equal(connections.copy.sslProfileId, undefined);
  assert.deepEqual(connections.copy.sshOptions, changed);
  assert.deepEqual(connections.copy.sslOptions, ssl);
  assert.deepEqual(storage.resolveConnectionProfiles(original).sshOptions, ssh);
  assert.equal(storage.resolveConnectionProfiles(original).sslOptions.verifyServer, false);
  assert.deepEqual(storage.getConnections(), connections);
});

test('a legacy re-export retains inline options without dangling IDs, never silently downgrades TLS', () => {
  const cert = storage.saveConnectionProfile({ type: 'ssl', name: 'TLS', options: ssl });
  const login = storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh });
  storage.addConnection({ name: 'source', sshProfileId: login.id, sslProfileId: cert.id });
  const bundle = storage.exportConnectionsBundle();
  for (const options of [{}, { verifyServer: 'false' }]) {
    assert.throws(() => storage.importConnectionsBundle({
      ...bundle, profiles: [{ ...cert, options }, login],
    }), /Invalid connection profile/);
    assert.deepEqual(storage.exportConnectionsBundle(), bundle);
  }
  storage.importConnectionsBundle({ connections: bundle.connections, groups: [] });
  const [restored] = storage.getConnections(true);
  assert.deepEqual(restored.sshOptions, ssh);
  assert.deepEqual(restored.sslOptions, ssl);
  assert.equal(restored.sshProfileId, undefined);
  assert.equal(restored.sslProfileId, undefined);
  assert.throws(() => storage.importConnectionsBundle([{ name: 'broken', sslProfileId: cert.id }]), /SSL/);
});

test('invalid input or a failed write leaves all previous connection data intact', () => {
  const profile = storage.saveConnectionProfile({ type: 'ssh', name: 'jump', options: ssh });
  const group = storage.addGroup('original');
  storage.addConnection({ name: 'one', groupId: group.id, sshProfileId: profile.id });
  const original = storage.exportConnectionsBundle();
  const bundle = {
    connections: [{ name: 'other', sshProfileId: profile.id }],
    profiles: [{ ...profile, options: { ...ssh, host: 'other.test' } }],
    groups: [],
  };
  for (const invalid of [{}, { ...bundle, groups: [null] }, { ...bundle, connections: [null] }]) {
    assert.throws(() => storage.importConnectionsBundle(invalid));
    assert.deepEqual(storage.exportConnectionsBundle(), original);
  }
  const { setItem } = localStorage;
  let writes = 0;
  localStorage.setItem = function (key, value) {
    if (++writes === 3) throw new Error('Quota exceeded');
    setItem.call(this, key, value);
  };
  assert.throws(() => storage.importConnectionsBundle(bundle), /Quota exceeded/);
  assert.deepEqual(storage.exportConnectionsBundle(), original);
});

test('missing or wrong-type references never fall back to inline credentials or plaintext', () => {
  const cert = storage.saveConnectionProfile({ type: 'ssl', name: 'TLS', options: ssl });
  assert.throws(() => storage.resolveConnectionProfiles({ sshProfileId: cert.id, sshOptions: ssh }), /SSH/);
  assert.throws(() => storage.resolveConnectionProfiles({ sslProfileId: 'missing' }), /SSL/);
});

test('import rejects ambiguous IDs before changing local data and preserves unrelated profiles', () => {
  const original = storage.saveConnectionProfile({ name: 'jump', type: 'ssh', options: ssh });
  storage.addConnection({ name: 'original', sshProfileId: original.id });
  const imported = { ...original, id: 'another', options: { ...ssh, port: 2222 } };
  const connections = [{ name: 'imported', sshProfileId: imported.id }];
  assert.throws(() => storage.importConnectionsBundle({
    connections, profiles: [imported, imported],
  }), /Invalid connection profile/);
  assert.equal(storage.getProfileConnections(original).length, 1);
  storage.importConnectionsBundle({ connections, profiles: [imported] });
  assert.deepEqual(storage.getConnectionProfiles().map(profile => profile.name), ['jump', 'jump (2)']);
  assert.equal(storage.resolveConnectionProfiles(storage.getConnections(true)[0]).sshOptions.port, 2222);
});

test('legacy inline connections retain authentication type and certificate policy', () => {
  const legacy = { name: 'inline', sshOptions: ssh, sslOptions: { ca: 'old.pem' } };
  storage.importConnectionsBundle([legacy]);
  const config = storage.resolveConnectionProfiles(storage.getConnections(true)[0]);
  assert.deepEqual(config.sshOptions, ssh);
  assert.equal(createOptions('ssh', config.sshOptions).authType, 'password');
  assert.equal(createOptions('ssl', config.sslOptions).verifyServer, false);
  assert.equal(createOptions('ssl').verifyServer, true);
});

test('only the selected SSH authentication method is used and saved', () => {
  const options = {
    ...ssh, privatekey: 'id', privatekeybookmark: 'bookmark', passphrase: 'secret', agentPath: '/agent',
  };
  const key = getSSHClientOptions(options, (path, bookmark) => [path, bookmark]);
  assert.deepEqual(key.privateKey, ['id', 'bookmark']);
  assert.equal(key.passphrase, options.passphrase);
  assert.equal(key.password, undefined);
  const agent = activeSSHOptions({ ...options, authType: 'agent' });
  assert.equal(getSSHClientOptions(agent).agent, options.agentPath);
  assert.equal(agent.password, undefined);
  assert.equal(agent.privatekeybookmark, undefined);
  assert.equal(agent.passphrase, undefined);
  assert.deepEqual(activeSSHOptions({ ...options, authType: 'password' }), { ...ssh, authType: 'password' });
  assert.equal(invalidSSHField({ ...ssh, port: 65536 }), 'port');
  assert.equal(invalidSSHField({ ...ssh, username: '  ' }), 'username');
});
