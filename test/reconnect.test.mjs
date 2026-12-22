import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import Vue from 'vue';
import redisClient from '@/redisClient.js';
import NewConnectionDialog from '../src/components/NewConnectionDialog.vue';
import Wrapper from '../src/components/ConnectionWrapper.vue';
import CliTab from '../src/components/CliTab.vue';

test('switching profiles cancels an outstanding connection test and ignores its late reply', async () => {
  const dialog = new Vue(NewConnectionDialog);
  const messages = [];
  dialog.$t = key => key;
  dialog.$message = { success: msg => messages.push(msg), error: msg => messages.push(msg) };
  dialog.profiles = ['a', 'b'].map(id => ({ id, type: 'ssh' }));
  dialog.enabled.ssh = true;
  dialog.connection.sshProfileId = 'a';
  await Vue.nextTick();

  const client = new EventEmitter();
  let finish;
  client.ping = () => new Promise((resolve) => { finish = resolve; });
  client.disconnect = () => { client.closed = true; };
  redisClient.connect = async () => client;
  const first = dialog.testConnection();
  await Vue.nextTick();
  dialog.connection.sshProfileId = 'b';
  await Vue.nextTick();
  assert.equal(client.closed, true);
  redisClient.connect = async () => { throw new Error('rejected'); };
  await dialog.testConnection();
  finish('PONG');
  await first;
  assert.deepEqual(messages, ['rejected']);
  dialog.$destroy();
});

function reconnect() {
  const previous = { options: { db: 0 } };
  const controller = new AbortController();
  const next = Object.assign(new EventEmitter(), {
    options: { db: 0, connectTimeout: 1000 }, status: 'ready', ping: async () => 'PONG',
    disconnect() { this.disconnected = true; },
  });
  redisClient.connect = async () => next;
  const operateItem = { selectedDbIndex: 0 };
  const errors = [];
  const replacements = [];
  const view = {
    ...Wrapper.methods, client: previous, controller, config: { connectionName: 'one' },
    $refs: { operateItem, keyList: { resetKeyList() {} } },
    $bus: { $emit(...args) { replacements.push(args); } },
    $message: { error({ message }) { errors.push(message); } },
    $t: key => key,
    $nextTick() {},
  };
  return { view, previous, controller, next, operateItem, errors, replacements };
}

test('wait for PING and follow database changes during both PING and SELECT', async () => {
  const { view, previous, controller, next, operateItem, replacements } = reconnect();
  const selected = [];
  next.ping = async () => { operateItem.selectedDbIndex = 1; };
  next.select = async (db) => {
    assert.equal(controller.signal.aborted, false);
    selected.push(db);
    operateItem.selectedDbIndex = 2;
  };
  await view.connect();
  assert.deepEqual(selected, [1, 2]);
  assert.equal(next.options.db, 2);
  assert.equal(view.client, next);
  assert.equal(controller.signal.aborted, true);
  assert.deepEqual(replacements, [['replaceClient', previous, next]]);
});

for (const command of ['ping', 'select']) {
  test(`keep the working session on ${command} timeout`, { timeout: 1000 }, async () => {
    const { view, previous, controller, next, operateItem, errors, replacements } = reconnect();
    operateItem.selectedDbIndex = 1;
    next.options.connectTimeout = 25;
    next[command] = () => new Promise((resolve) => {
      next.disconnect = () => { next.disconnected = true; resolve(); };
    });
    await view.connect();
    assert.equal(view.client, previous);
    assert.equal(view.pending, null);
    assert.equal(controller.signal.aborted, false);
    assert.equal(next.disconnected, true);
    assert.deepEqual(errors, ['one: message.test_connection_timeout']);
    assert.deepEqual(replacements, []);
  });

  test(`preserve the original session when ${command} fails after ready`, async () => {
    const { view, previous, controller, next, operateItem, errors, replacements } = reconnect();
    operateItem.selectedDbIndex = 1;
    next[command] = async () => { throw new Error('rejected'); };
    await view.connect();
    assert.equal(view.client, previous);
    assert.equal(view.pending, null);
    assert.equal(controller.signal.aborted, false);
    assert.equal(next.disconnected, true);
    assert.deepEqual(errors, ['one: rejected']);
    assert.deepEqual(replacements, []);
  });
}

test('a cancelled replacement cannot take over even if PING succeeds later', async () => {
  const { view, previous, next, errors, replacements } = reconnect();
  next.ping = async () => view.pending.abort();
  await view.connect();
  assert.equal(view.client, previous);
  assert.equal(next.disconnected, true);
  assert.deepEqual(errors, []);
  assert.deepEqual(replacements, []);
});

test('a new CLI socket cannot execute a previous WATCH/MULTI queue', () => {
  const messages = [];
  const cli = {
    ...CliTab.methods, watching: true, multiQueue: [['set', 'key', 'value']],
    anoClient: { disconnect() {} }, initShow() {}, appendToHistory() {},
    scrollToBottom(message) { messages.push(message); },
    paramsTrim: 'exec', paramsArr: ['exec'], content: [],
  };
  CliTab.watch.client.call(cli);
  assert.equal(cli.watching, false);
  assert.equal(cli.multiQueue, null);
  cli.consoleExec();
  assert.match(messages[0], /WATCH.*discarded/);
  assert.match(messages[1], /EXEC without MULTI/);
});
