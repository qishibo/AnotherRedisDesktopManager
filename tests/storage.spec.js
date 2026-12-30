/**
 * @jest-environment jsdom
 */
import storage from '@/storage';

beforeEach(() => {
  localStorage.clear();
});

describe('storage basics', () => {
  it('createUniqId returns a timestamp-prefixed unique id', () => {
    const id = storage.createUniqId();
    expect(id).toMatch(/^\d+_[a-z0-9]+$/);
  });

  it('get/set storage key mappings', () => {
    expect(storage.getStorageKeyMap()).toEqual({
      cli_tip: 'cliTips',
      last_db: 'lastSelectedDb',
      custom_db: 'customDbName',
      search_tip: 'searchTips',
      connection_groups: 'connectionGroups',
    });
    expect(storage.getStorageKeyMap('cli_tip')).toBe('cliTips');
    expect(storage.getStorageKeyMap('unknown')).toBeUndefined();
  });

  it('builds storage keys by type and connection name', () => {
    expect(storage.initStorageKey('prefix', 'conn')).toBe('prefix_conn');
    expect(storage.getStorageKeyByName('last_db', 'conn')).toBe('lastSelectedDb_conn');
    expect(storage.getStorageKeyByName()).toBe('cliTips_');
  });
});

describe('storage groups', () => {
  it('getGroups returns [] when empty and roundtrips setGroups', () => {
    expect(storage.getGroups()).toEqual([]);
    const groups = [{ id: 'g1', name: 'Group 1' }];
    storage.setGroups(groups);
    expect(storage.getGroups()).toEqual(groups);
  });

  it('addGroup appends a group and rejects duplicate names', () => {
    const group = storage.addGroup('Group 1');
    expect(group).toEqual({ id: expect.stringMatching(/^\d+_[a-z0-9]+$/), name: 'Group 1' });
    expect(storage.getGroups()).toEqual([group]);

    expect(storage.addGroup('Group 1')).toBe(false);
    expect(storage.getGroups()).toHaveLength(1);
  });

  it('renameGroup renames existing groups with validation', () => {
    const g1 = storage.addGroup('Group 1');
    storage.addGroup('Group 2');

    expect(storage.renameGroup('', 'New')).toBe(false);
    expect(storage.renameGroup(g1.id, '')).toBe(false);
    expect(storage.renameGroup('missing', 'New')).toBe(false);
    expect(storage.renameGroup(g1.id, 'Group 2')).toBe(false);

    expect(storage.renameGroup(g1.id, 'New Group')).toBe(true);
    expect(storage.getGroups().find(g => g.id === g1.id).name).toBe('New Group');
  });

  it('deleteGroup removes the group and clears groupId on connections', () => {
    const group = storage.addGroup('Group 1');
    storage.addConnection({
      host: '127.0.0.1',
      port: 6379,
      name: 'conn1',
      groupId: group.id,
    });

    expect(storage.deleteGroup('')).toBe(false);
    expect(storage.deleteGroup(group.id)).toBe(true);
    expect(storage.getGroups()).toEqual([]);
    expect(Object.values(storage.getConnections())).toHaveLength(1);
    expect(Object.values(storage.getConnections())[0].groupId).toBeNull();
  });
});

describe('storage settings and formatters', () => {
  it('getSetting/saveSettings handle defaults and key lookup', () => {
    expect(storage.getSetting()).toEqual({});
    expect(storage.getSetting('fontFamily')).toBeUndefined();

    storage.saveSettings({ fontFamily: ['Arial'], theme: 'dark' });
    expect(storage.getSetting()).toEqual({ fontFamily: ['Arial'], theme: 'dark' });
    expect(storage.getSetting('theme')).toBe('dark');
  });

  it('getFontFamily returns defaults and formats custom fonts', () => {
    const defaultFont = storage.getFontFamily();
    expect(defaultFont).toContain('"-apple-system"');
    expect(defaultFont).toContain('"Microsoft YaHei"');

    storage.saveSettings({ fontFamily: ['Default Initial'] });
    expect(storage.getFontFamily()).toBe(defaultFont);

    storage.saveSettings({ fontFamily: [] });
    expect(storage.getFontFamily()).toBe(defaultFont);

    storage.saveSettings({ fontFamily: ['Arial', 'monospace'] });
    expect(storage.getFontFamily()).toBe('"Arial","monospace"');
  });

  it('getCustomFormatter/saveCustomFormatters roundtrip and lookup', () => {
    expect(storage.getCustomFormatter()).toEqual([]);

    const formatters = [
      { name: 'viewer1', command: '/bin/cat', params: '{VALUE}' },
      { name: 'viewer2', command: '/bin/echo', params: '{KEY}' },
    ];
    storage.saveCustomFormatters(formatters);

    expect(storage.getCustomFormatter()).toEqual(formatters);
    expect(storage.getCustomFormatter('viewer2')).toEqual(formatters[1]);
    expect(storage.getCustomFormatter('missing')).toBeUndefined();
  });
});

describe('storage protobuf profiles', () => {
  const redisKeyHex = Buffer.from('poc:key').toString('hex');

  it('getProtobufStore returns an empty store by default and roundtrips', () => {
    expect(storage.getProtobufStore()).toEqual({ profiles: {}, bindings: {} });

    const store = { profiles: { p1: { id: 'p1', paths: ['a'] } }, bindings: {} };
    storage.saveProtobufStore(store);
    expect(storage.getProtobufStore()).toEqual(store);
  });

  it('findProtobufProfileIdByPaths matches exact paths', () => {
    const store = {
      profiles: {
        p1: { id: 'p1', paths: ['a', 'b'] },
        p2: { id: 'p2', paths: ['a'] },
      },
      bindings: {},
    };

    expect(storage.findProtobufProfileIdByPaths(store, ['a'])).toBe('p2');
    expect(storage.findProtobufProfileIdByPaths(store, ['a', 'b'])).toBe('p1');
    expect(storage.findProtobufProfileIdByPaths(store, ['b'])).toBeNull();
  });

  it('bindProtobufProfile creates or reuses profiles and getProtobufProfileByRedisKey finds them', () => {
    expect(storage.bindProtobufProfile('', { paths: ['a'] })).toBeNull();
    expect(storage.bindProtobufProfile(redisKeyHex, { paths: [] })).toBeNull();
    expect(storage.bindProtobufProfile(redisKeyHex, {})).toBeNull();

    const profile = storage.bindProtobufProfile(redisKeyHex, {
      name: 'Profile A',
      paths: ['root', 'child'],
      bookmarks: ['one'],
    });
    expect(profile).toEqual({
      id: expect.stringMatching(/^\d+_[a-z0-9]+$/),
      name: 'Profile A',
      paths: ['root', 'child'],
      bookmarks: ['one'],
    });
    expect(storage.getProtobufProfileByRedisKey(redisKeyHex)).toEqual(profile);
    expect(storage.getProtobufProfileByRedisKey('')).toBeNull();
    expect(storage.getProtobufProfileByRedisKey('deadbeef')).toBeNull();

    const sameProfile = storage.bindProtobufProfile(redisKeyHex, {
      name: 'Different Name',
      paths: ['root', 'child'],
      bookmarks: ['two'],
    });
    expect(sameProfile.id).toBe(profile.id);
    expect(sameProfile.name).toBe('Profile A');
    expect(sameProfile.bookmarks).toEqual(['two']);
    expect(Object.keys(storage.getProtobufStore().profiles)).toHaveLength(1);
  });

  it('unbindProtobufProfile removes the binding', () => {
    storage.bindProtobufProfile(redisKeyHex, {
      name: 'Profile A',
      paths: ['root'],
    });
    expect(storage.getProtobufProfileByRedisKey(redisKeyHex)).not.toBeNull();

    storage.unbindProtobufProfile('');
    expect(storage.getProtobufProfileByRedisKey(redisKeyHex)).not.toBeNull();

    storage.unbindProtobufProfile(redisKeyHex);
    expect(storage.getProtobufProfileByRedisKey(redisKeyHex)).toBeNull();
    expect(storage.getProtobufStore().bindings).toEqual({});
  });
});

describe('storage connections', () => {
  it('addConnection assigns key, name and incrementing order', () => {
    const conn1 = {
      host: '127.0.0.1',
      port: 6379,
      name: 'conn',
    };
    const conn2 = {
      host: '127.0.0.1',
      port: 6380,
      name: 'conn',
    };

    storage.addConnection(conn1);
    storage.addConnection(conn2);

    expect(conn1.key).toMatch(/^\d+_[a-z0-9]+$/);
    expect(conn1.order).toBe(1);
    expect(conn1.name).toBe('conn');
    expect(conn2.key).toMatch(/^\d+_[a-z0-9]+$/);
    expect(conn2.order).toBe(2);
    expect(conn2.name).toMatch(/^conn \([a-z0-9]+\)$/);

    const connections = storage.getConnections();
    expect(Object.keys(connections)).toHaveLength(2);
    expect(connections[conn1.key]).toEqual(conn1);
    expect(connections[conn2.key]).toEqual(conn2);
  });

  it('getConnections can return a sorted list', () => {
    const conns = {
      k2: { key: 'k2', host: 'h', port: 2, name: 'b', order: 2 },
      k1: { key: 'k1', host: 'h', port: 1, name: 'a', order: 1 },
    };
    storage.setConnections(conns);

    expect(storage.getConnections()).toEqual(conns);
    expect(storage.getConnections(true).map(conn => conn.key)).toEqual(['k1', 'k2']);
  });

  it('editConnectionItem updates both the passed connection and storage', () => {
    const conn = { host: '127.0.0.1', port: 6379, name: 'conn' };
    storage.addConnection(conn);

    storage.editConnectionItem(conn, { name: 'renamed', port: 6380 });
    expect(conn.name).toBe('renamed');
    expect(conn.port).toBe(6380);

    const stored = storage.getConnections()[conn.key];
    expect(stored.name).toBe('renamed');
    expect(stored.port).toBe(6380);

    expect(storage.editConnectionItem({ host: 'none', port: 1, name: 'none' }, { port: 2 }))
      .toBeUndefined();
  });

  it('editConnectionByKey updates an existing connection', () => {
    const conn = { key: 'fixed-key', host: '127.0.0.1', port: 6379, name: 'conn', order: 1 };
    storage.setConnections({ 'fixed-key': { ...conn } });

    storage.editConnectionByKey({ ...conn, port: 6380 });

    expect(storage.getConnections()['fixed-key'].port).toBe(6380);
  });

  it('deleteConnection removes the connection and related storage keys', () => {
    const conn = { host: '127.0.0.1', port: 6379, name: 'conn' };
    storage.addConnection(conn);

    const connectionName = storage.getConnectionName(conn);
    const tipKey = storage.getStorageKeyByName('cli_tip', connectionName);
    localStorage.setItem(tipKey, 'tip');
    localStorage.setItem('cliTips_other', 'keep');

    storage.deleteConnection(conn);

    expect(storage.getConnections()).toEqual({});
    expect(localStorage.getItem(tipKey)).toBeNull();
    expect(localStorage.getItem('cliTips_other')).toBe('keep');
  });

  it('getConnectionKey handles empty, existing, unique and composed keys', () => {
    expect(storage.getConnectionKey({})).toBe('');
    expect(storage.getConnectionKey({ key: 'existing' })).toBe('existing');

    const uniqueKey = storage.getConnectionKey({
      host: 'h',
      port: 1,
      name: 'n',
    }, true);
    expect(uniqueKey).toMatch(/^\d+_[a-z0-9]+$/);

    expect(storage.getConnectionKey({
      host: 'h',
      port: 1,
      name: 'n',
    })).toBe('h1n');
  });

  it('getConnectionName falls back to host@port', () => {
    expect(storage.getConnectionName({ host: '127.0.0.1', port: 6379 })).toBe('127.0.0.1@6379');
    expect(storage.getConnectionName({ host: '127.0.0.1', port: 6379, name: 'test' }))
      .toBe('test');
  });

  it('sortConnections sorts by order, then key', () => {
    const ordered = [
      { key: 'b', order: 2 },
      { key: 'a', order: 1 },
    ];
    storage.sortConnections(ordered);
    expect(ordered.map(conn => conn.key)).toEqual(['a', 'b']);

    const unordered = [
      { key: 'b' },
      { key: 'a' },
      { key: 'c' },
    ];
    storage.sortConnections(unordered);
    expect(unordered.map(conn => conn.key)).toEqual(['a', 'b', 'c']);
  });

  it('reOrderAndStore rewrites orders and saves connections', () => {
    const connections = [
      { key: 'k2', host: 'h', port: 2, name: 'b' },
      { key: 'k1', host: 'h', port: 1, name: 'a' },
    ];
    const result = storage.reOrderAndStore(connections);

    expect(result.k2.order).toBe(0);
    expect(result.k1.order).toBe(1);
    expect(storage.getConnections()).toEqual(result);
  });

  it('exportConnectionsBundle returns sorted connections and groups', () => {
    const g1 = storage.addGroup('Group 1');
    const conn1 = { host: 'h', port: 2, name: 'b', order: 2, groupId: g1.id };
    const conn2 = { host: 'h', port: 1, name: 'a', order: 1 };
    storage.addConnection(conn1);
    storage.addConnection(conn2);

    const bundle = storage.exportConnectionsBundle();
    expect(bundle.groups).toEqual([g1]);
    expect(bundle.connections.map(conn => conn.name)).toEqual(['a', 'b']);
    expect(bundle.connections[1].groupId).toBe(g1.id);
  });

  it('importConnectionsBundle imports a legacy array and resets existing data', () => {
    storage.addGroup('Old Group');
    storage.addConnection({ host: 'old', port: 1, name: 'old' });

    storage.importConnectionsBundle([
      { key: 'old-key', db: 3, host: 'new', port: 6379, name: 'new', groupId: 'missing' },
    ]);

    expect(storage.getGroups()).toEqual([]);
    const connections = storage.getConnections(true);
    expect(connections).toHaveLength(1);
    expect(connections[0]).toMatchObject({
      host: 'new',
      port: 6379,
      name: 'new',
      groupId: null,
      order: 1,
    });
    expect(connections[0].key).not.toBe('old-key');
    expect(connections[0].db).toBeUndefined();
  });

  it('importConnectionsBundle validates groups and keeps valid group bindings', () => {
    storage.importConnectionsBundle({
      connections: [
        { host: 'h1', port: 1, name: 'valid', groupId: 'g1' },
        { host: 'h2', port: 2, name: 'invalid', groupId: 'missing' },
      ],
      groups: [
        { id: 'g1', name: 'Group 1' },
        { id: '', name: 'No Id' },
        { id: 'g2' },
      ],
    });

    expect(storage.getGroups()).toEqual([{ id: 'g1', name: 'Group 1' }]);
    const connections = storage.getConnections();
    const byName = Object.values(connections).reduce((acc, conn) => ({
      ...acc,
      [conn.name]: conn,
    }), {});
    expect(byName.valid.groupId).toBe('g1');
    expect(byName.invalid.groupId).toBeNull();
  });

  it('importConnectionsBundle handles empty or invalid config', () => {
    storage.importConnectionsBundle(null);
    expect(storage.getConnections()).toEqual({});
    expect(storage.getGroups()).toEqual([]);

    storage.importConnectionsBundle({ connections: 'invalid', groups: 'invalid' });
    expect(storage.getConnections()).toEqual({});
    expect(storage.getGroups()).toEqual([]);
  });
});

describe('storage hookAfterDelConnection', () => {
  it('removes all storage keys for a connection name', () => {
    const connection = { host: 'h', port: 1, name: 'conn' };
    const types = Object.keys(storage.getStorageKeyMap());

    types.forEach((type) => {
      localStorage.setItem(storage.getStorageKeyByName(type, 'conn'), 'value');
    });
    localStorage.setItem('unrelated', 'keep');

    storage.hookAfterDelConnection(connection);

    types.forEach((type) => {
      expect(localStorage.getItem(storage.getStorageKeyByName(type, 'conn'))).toBeNull();
    });
    expect(localStorage.getItem('unrelated')).toBe('keep');
  });
});
