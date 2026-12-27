import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import Vue from 'vue';
import Redis from 'ioredis';
import redisClient from '@/redisClient.js';
import NewConnectionDialog from '../src/components/NewConnectionDialog.vue';
import Wrapper from '../src/components/ConnectionWrapper.vue';
import Menu from '../src/components/ConnectionMenu.vue';
import CliTab from '../src/components/CliTab.vue';
import Hash from '../src/components/contents/KeyContentHash.vue';
import SetContent from '../src/components/contents/KeyContentSet.vue';
import Zset from '../src/components/contents/KeyContentZset.vue';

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

const nextTurn = () => new Promise(resolve => setImmediate(resolve));

function reconnect() {
  const previous = { options: { db: 0 } };
  const controller = new AbortController();
  const next = Object.assign(new EventEmitter(), {
    options: { db: 0, connectTimeout: 1000 }, status: 'ready', ping: async () => 'PONG',
    disconnect() { this.disconnected = true; },
  });
  redisClient.connect = async () => next;
  const operateItem = { selectedDbIndex: 0, setDb() {}, resetStatus() {} };
  const errors = [];
  const replacements = [];
  const view = Object.assign(Wrapper.data(), {
    ...Wrapper.methods, client: previous, controller, config: { connectionName: 'one' },
    $refs: { operateItem, keyList: { resetKeyList() {} } },
    $bus: { $emit(...args) { replacements.push(args); } },
    $message: { error({ message }) { errors.push(message); } },
    $t: key => key,
    $nextTick() {},
    startPingInterval() {},
  });
  return { view, previous, controller, next, operateItem, errors, replacements };
}

function openFromMenu() {
  Object.defineProperty(global, 'localStorage', { configurable: true, value: { getItem() {} } });
  const { view, next, replacements } = reconnect();
  view.client = null;
  view.controller = null;
  view.$refs.connectionMenu = { open() {}, close() {} };
  const menu = {
    client: null,
    $bus: view.$bus,
    config: view.config,
    $parent: { $parent: { $parent: view } },
  };
  return {
    view,
    next,
    events: replacements,
    openCli: () => Menu.methods.openCli.call(menu),
  };
}

['closed', 'starting'].forEach((state) => {
  test(`opening CLI on a ${state} connection uses the ready client`, async () => {
    const menu = openFromMenu();
    menu.next.status = 'connecting';
    if (state === 'starting') menu.view.openConnection();
    menu.openCli();
    await nextTurn();
    assert.deepEqual(menu.events, []);
    menu.next.status = 'ready';
    menu.next.emit('ready');
    await nextTurn();
    assert.deepEqual(menu.events, [['openStatus', menu.next, 'one'], ['openCli', menu.next, 'one']]);
  });
});

test('closing during startup discards pending CLI requests', async () => {
  const { view, events, openCli } = openFromMenu();
  openCli();
  view.closeConnection('one');
  view.openConnection();
  await nextTurn();
  assert.deepEqual(events.map(([name]) => name), ['removeAllTab', 'openStatus']);
});

test('replacement clients have server metadata before key tabs see them', async () => {
  const { view, previous } = reconnect();
  previous.ardmInfo = { redis_version: '8.4.0' };
  let info;
  view.$bus.$emit = (event, old, client) => { info = client.ardmInfo; };
  await view.connect();
  assert.deepEqual(info, previous.ardmInfo);
});

[
  [Hash, 'hscanBuffer', 'hashData'],
  [SetContent, 'sscanBuffer', 'setData'],
  [Zset, 'zscanBuffer', 'zsetData'],
].forEach(([Content, command, rows]) => {
  test(`${command} continues at the same cursor after reconnect without losing edits`, async () => {
    const client = new Redis({ lazyConnect: true });
    const page = value => (command === 'sscanBuffer' ? [value] : [value, '1']);
    let pending;
    client[command] = ([, cursor], reply) => {
      if (cursor === '0') reply(null, ['17', page('first')]);
      else pending = reply;
    };
    const view = Object.assign(Content.data(), Content.methods, {
      client,
      redisKey: 'k',
      filterValue: 'f',
      pageSize: 1,
      initTotal() {},
      initTTL() {},
      $message: { error: assert.fail },
    });
    view.initShow();
    await nextTurn();
    [view.beforeEditItem] = view[rows];
    view.editLineItem = { value: 'unsaved' };
    const requests = [];
    view.client = {
      [command](args, reply) { requests.push(args); reply(null, ['0', page('final')]); },
    };
    pending(new Error('Connection is closed.'));
    view.initShow(false);
    await nextTurn();
    assert.deepEqual(requests, [['k', '17', 'MATCH', '*f*', 'COUNT', '2000']]);
    assert.equal(view[rows].length, 2);
    assert.equal(view[rows][0], view.beforeEditItem);
    assert.deepEqual(view.editLineItem, { value: 'unsaved' });
  });
});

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
