import { isDeepStrictEqual } from 'util';
import utils from './util';
import { invalidSSHField } from './connectionOptions';

const { randomString } = utils;
export const profileTypes = ['ssh', 'ssl'];

function usesProfile(item) {
  return item.sshProfileId || item.sslProfileId;
}

function hasProfileSnapshot(item) {
  return profileTypes.some(type => item[`${type}ProfileId`] && item[`${type}Options`]);
}

function validProfileOptions(type, options) {
  if (!options || typeof options !== 'object' || Array.isArray(options)) {
    return false;
  }
  return type === 'ssl' ? typeof options.verifyServer === 'boolean' : !invalidSSHField(options);
}

// Legacy clients retain exported IDs and inline settings, but drop the profiles table.
function normalizeConnection(connection, legacy, profiles = []) {
  const item = { ...connection };
  profileTypes.forEach((type) => {
    const id = `${type}ProfileId`;
    const options = `${type}Options`;
    if (!item[id]) {
      return;
    }
    // Only relink a legacy copy when its settings still match the local profile.
    const profile = profiles.find(entry => entry.id === item[id]);
    const changed = profile && profile.type === type
      && !isDeepStrictEqual(profile.options, item[options]);
    if (legacy && (!profile || changed) && validProfileOptions(type, item[options])) {
      delete item[id];
    } else {
      delete item[options];
    }
  });
  return item;
}

function connectionSettings(connection) {
  const settings = { ...connection, groupId: connection.groupId || null };
  // A legacy import assigns a new key and can reorder the list.
  delete settings.key;
  delete settings.order;
  delete settings.connectionName;
  delete settings.db;
  return settings;
}

export default {
  createUniqId() {
    return `${Date.now()}_${randomString(5)}`;
  },
  getGroups() {
    const raw = localStorage.getItem(this.getStorageKeyMap('connection_groups'));

    return raw ? JSON.parse(raw) : [];
  },
  setGroups(groups) {
    localStorage.setItem(this.getStorageKeyMap('connection_groups'), JSON.stringify(groups));
  },
  addGroup(name) {
    const groups = this.getGroups();

    // already exists
    if (groups.some(group => group.name === name)) {
      return false;
    }

    const group = { id: this.createUniqId(), name };
    groups.push(group);
    this.setGroups(groups);

    return group;
  },
  renameGroup(id, name) {
    const groups = this.getGroups();
    const target = groups.find(group => group.id === id);

    if (!id || !name || !target) {
      return false;
    }

    if (groups.some(group => group.name === name)) {
      return false;
    }

    target.name = name;
    this.setGroups(groups);

    return true;
  },
  deleteGroup(id) {
    if (!id) {
      return false;
    }

    this.setGroups(this.getGroups().filter(group => group.id !== id));

    const connections = this.getConnections();

    // delete group info in connections
    Object.keys(connections).forEach((key) => {
      if (connections[key].groupId === id) {
        connections[key].groupId = null;
      }
    });

    this.setConnections(connections);
    return true;
  },
  getSetting(key) {
    let settings = localStorage.getItem('settings');
    settings = settings ? JSON.parse(settings) : {};

    return key ? settings[key] : settings;
  },
  saveSettings(settings) {
    settings = JSON.stringify(settings);
    return localStorage.setItem('settings', settings);
  },
  getFontFamily() {
    let fontFamily = this.getSetting('fontFamily');

    // set to default font-family
    if (
      !fontFamily || !fontFamily.length
      || fontFamily.toString() === 'Default Initial'
    ) {
      fontFamily = ['-apple-system', 'BlinkMacSystemFont', 'Segoe UI', 'Helvetica',
        'Arial', 'sans-serif', 'Microsoft YaHei', 'Apple Color Emoji', 'Segoe UI Emoji'];
    }

    return fontFamily.map(line => `"${line}"`).join(',');
  },
  getCustomFormatter(name = '') {
    let formatters = localStorage.getItem('customFormatters');
    formatters = formatters ? JSON.parse(formatters) : [];

    if (!name) {
      return formatters;
    }

    for (const line of formatters) {
      if (line.name === name) {
        return line;
      }
    }
  },
  saveCustomFormatters(formatters = []) {
    return localStorage.setItem('customFormatters', JSON.stringify(formatters));
  },
  getProtobufStore() {
    const raw = localStorage.getItem('protobufStore');
    return raw ? JSON.parse(raw) : { profiles: {}, bindings: {} };
  },
  saveProtobufStore(store) {
    localStorage.setItem('protobufStore', JSON.stringify(store));
  },
  findProtobufProfileIdByPaths(store, paths = []) {
    const pathsKey = JSON.stringify(paths);

    return Object.keys(store.profiles).find(
      id => JSON.stringify(store.profiles[id].paths) === pathsKey,
    ) || null;
  },
  getProtobufProfileByRedisKey(redisKeyHex) {
    if (!redisKeyHex) {
      return null;
    }

    const store = this.getProtobufStore();
    const binding = store.bindings[redisKeyHex];

    return binding ? store.profiles[binding.pid] : null;
  },
  bindProtobufProfile(redisKeyHex, profile = {}) {
    if (!redisKeyHex || !profile.paths || !profile.paths.length) {
      return null;
    }

    const store = this.getProtobufStore();
    let profileId = this.findProtobufProfileIdByPaths(store, profile.paths);

    // new profile
    if (!profileId) {
      profileId = this.createUniqId();
      store.profiles[profileId] = {
        id: profileId,
        name: profile.name || '',
        paths: profile.paths,
        bookmarks: profile.bookmarks || [],
      };
    }
    // exists profile, path & name not changed, update bookmark
    else {
      store.profiles[profileId].bookmarks = profile.bookmarks || [];
    }

    store.bindings[redisKeyHex] = { pid: profileId };
    this.saveProtobufStore(store);

    return store.profiles[profileId];
  },
  unbindProtobufProfile(redisKeyHex) {
    if (!redisKeyHex) {
      return;
    }

    const store = this.getProtobufStore();
    delete store.bindings[redisKeyHex];
    this.saveProtobufStore(store);
  },
  getConnectionProfiles() {
    return JSON.parse(localStorage.getItem('connectionProfiles') || '[]');
  },
  saveConnectionProfile({
    id, type, name, options,
  }) {
    const profiles = this.getConnectionProfiles();
    const index = profiles.findIndex(item => item.type === type && item.id === id);
    const trimmed = name.trim();
    if (!trimmed || (id && index < 0) || profiles.some(item => item.type === type
      && item.id !== id && item.name === trimmed)) {
      return null;
    }

    const profile = {
      id: id || this.createUniqId(), type, name: trimmed, options,
    };
    if (index < 0) {
      profiles.push(profile);
    } else {
      profiles[index] = profile;
    }
    localStorage.setItem('connectionProfiles', JSON.stringify(profiles));
    return profile;
  },
  getProfileConnections({ type, id }) {
    return Object.values(this.getConnections()).filter(item => item[`${type}ProfileId`] === id);
  },
  deleteConnectionProfile(profile) {
    if (this.getProfileConnections(profile).length) {
      return false;
    }
    const profiles = this.getConnectionProfiles()
      .filter(item => item.type !== profile.type || item.id !== profile.id);
    localStorage.setItem('connectionProfiles', JSON.stringify(profiles));
    return true;
  },
  // Expand references for connections and exports. Keep stored credentials in one place.
  resolveConnectionProfiles(connection, profiles = this.getConnectionProfiles()) {
    const config = { ...connection };
    profileTypes.forEach((type) => {
      const id = config[`${type}ProfileId`];
      if (!id) {
        return;
      }
      const profile = profiles.find(item => item.type === type && item.id === id);
      if (!profile || !validProfileOptions(type, profile.options)) {
        // Never fall back to a direct or unencrypted connection.
        throw new Error(`${type.toUpperCase()} profile not found`);
      }
      config[`${type}Options`] = { ...profile.options };
    });
    return config;
  },
  addConnection(connection) {
    this.editConnectionByKey(connection, '');
  },
  getConnections(returnList = false) {
    const legacy = JSON.parse(localStorage.getItem('connections') || '{}');
    const linked = JSON.parse(localStorage.getItem('profileConnections') || '{}');
    const connections = { ...legacy, ...linked };
    // Older builds also moved legacy imports into profileConnections without normalizing them.
    const snapshots = Object.keys(connections).filter(key => hasProfileSnapshot(connections[key]));
    if (snapshots.length) {
      const profiles = this.getConnectionProfiles();
      const originals = new Map(Object.values(linked)
        .filter(item => !hasProfileSnapshot(item)).map(item => [item.name, item]));
      snapshots.forEach((key) => {
        const item = normalizeConnection(connections[key], true, profiles);
        const original = originals.get(item.name);
        if (original && isDeepStrictEqual(connectionSettings(original), connectionSettings(item))) {
          delete connections[key];
          return;
        }
        if (original) {
          this.updateConnectionName(item, connections);
        }
        connections[key] = item;
      });
    }
    if (snapshots.length || Object.values(legacy).some(usesProfile)) {
      this.setConnections(connections);
    }

    if (returnList) {
      const list = Object.values(connections);
      this.sortConnections(list);
      return list;
    }

    return connections;
  },
  editConnectionByKey(connection, oldKey = '') {
    oldKey = connection.key || oldKey;
    const connections = this.getConnections();
    delete connections[oldKey];
    this.prepareConnection(connection, connections, oldKey);
    connections[connection.key] = connection;
    this.setConnections(connections);
  },
  prepareConnection(connection, connections, oldKey = '') {
    this.updateConnectionName(connection, connections);
    connection.key = this.getConnectionKey(connection, true);

    // new added has no order, add it. do not add when edit mode
    if (!oldKey && isNaN(connection.order)) {
      // connection.order = Object.keys(connections).length;
      const maxOrder = Math.max(...Object.values(connections).map(item => (!isNaN(item.order) ? item.order : 0)));
      connection.order = (maxOrder > 0 ? maxOrder : 0) + 1;
    }
  },
  editConnectionItem(connection, items = {}) {
    const key = this.getConnectionKey(connection);
    const connections = this.getConnections();

    if (!connections[key]) {
      return;
    }

    Object.assign(connection, items);
    Object.assign(connections[key], items);
    this.setConnections(connections);
  },
  updateConnectionName(connection, connections) {
    let name = this.getConnectionName(connection);

    for (const key in connections) {
      // if 'name' same with others, add random suffix
      if (this.getConnectionName(connections[key]) == name) {
        name += ` (${randomString(3)})`;
        break;
      }
    }

    connection.name = name;
  },
  getConnectionName(connection) {
    return connection.name || `${connection.host}@${connection.port}`;
  },
  setConnections(connections, extra = {}) {
    // Legacy clients cannot resolve references and would connect without SSH or TLS.
    const legacy = {};
    const linked = {};
    Object.keys(connections).forEach((key) => {
      const item = connections[key];
      const target = usesProfile(item) ? linked : legacy;
      target[key] = item;
    });
    this.writeConnectionData({ connections: legacy, profileConnections: linked, ...extra });
  },
  deleteConnection(connection) {
    const connections = this.getConnections();
    const key = this.getConnectionKey(connection);

    delete connections[key];

    this.hookAfterDelConnection(connection);
    this.setConnections(connections);
  },
  getConnectionKey(connection, forceUnique = false) {
    if (Object.keys(connection).length === 0) {
      return '';
    }

    if (connection.key) {
      return connection.key;
    }

    if (forceUnique) {
      return `${new Date().getTime()}_${randomString(5)}`;
    }

    return connection.host + connection.port + connection.name;
  },
  sortConnections(connections) {
    connections.sort((a, b) => {
      // drag ordered
      if (!isNaN(a.order) && !isNaN(b.order)) {
        return parseInt(a.order) <= parseInt(b.order) ? -1 : 1;
      }

      // no ordered, by key
      if (a.key && b.key) {
        return a.key < b.key ? -1 : 1;
      }

      return a.key ? 1 : (b.key ? -1 : 0);
    });
  },
  reOrderAndStore(connections = []) {
    const newConnections = {};

    for (const index in connections) {
      const connection = connections[index];
      connection.order = parseInt(index);
      newConnections[this.getConnectionKey(connection, true)] = connection;
    }

    this.setConnections(newConnections);

    return newConnections;
  },
  exportConnectionsBundle() {
    const connections = this.getConnections(true);
    const profiles = this.getConnectionProfiles()
      .filter(({ type, id }) => connections.some(item => item[`${type}ProfileId`] === id));
    return {
      // Older versions only read sshOptions and sslOptions.
      connections: connections.map(item => this.resolveConnectionProfiles(item, profiles)),
      groups: this.getGroups(),
      profiles,
    };
  },
  importConnectionsBundle(config) {
    const bundle = Array.isArray(config) ? { connections: config } : config;
    const { connections, groups = [], profiles = [] } = bundle || {};
    if (![connections, groups, profiles].every(Array.isArray)
      || groups.some(group => !group || !group.id || !group.name)
      || connections.some(item => !item || (!item.host && !item.name))) {
      throw new Error('Invalid connection file');
    }

    const ids = new Set();
    profiles.forEach((profile) => {
      if (!profile || !profileTypes.includes(profile.type) || !profile.id || ids.has(profile.id)
        || typeof profile.name !== 'string' || !profile.name.trim()
        || !validProfileOptions(profile.type, profile.options)) {
        throw new Error('Invalid connection profile');
      }
      ids.add(profile.id);
    });

    const groupIds = new Set(groups.map(group => group.id));
    const imported = {};
    connections.forEach((conn) => {
      const item = normalizeConnection(conn, bundle.profiles === undefined);
      this.resolveConnectionProfiles(item, profiles);
      delete item.key;
      delete item.db;
      item.groupId = item.groupId && groupIds.has(item.groupId) ? item.groupId : null;
      this.prepareConnection(item, imported);
      imported[item.key] = item;
    });

    const changes = { [this.getStorageKeyMap('connection_groups')]: groups };
    if (profiles.length) {
      const merged = this.getConnectionProfiles().filter(item => !ids.has(item.id));
      profiles.forEach((profile) => {
        const name = profile.name.trim();
        let unique = name;
        let suffix = 1;
        const names = new Set(merged.filter(item => item.type === profile.type)
          .map(item => item.name));
        while (names.has(unique)) {
          suffix += 1;
          unique = `${name} (${suffix})`;
        }
        merged.push({ ...profile, name: unique });
      });
      changes.connectionProfiles = merged;
    }

    this.setConnections(imported, changes);
  },
  // localStorage has no transaction. Restore earlier writes if a later one fails.
  writeConnectionData(changes) {
    const previous = [];
    try {
      Object.keys(changes).forEach((key) => {
        const value = localStorage.getItem(key);
        localStorage.setItem(key, JSON.stringify(changes[key]));
        previous.push([key, value]);
      });
    } catch (error) {
      previous.reverse().forEach(([key, value]) => {
        if (value === null) {
          localStorage.removeItem(key);
        } else {
          localStorage.setItem(key, value);
        }
      });
      throw error;
    }
  },
  getStorageKeyMap(type) {
    const typeMap = {
      cli_tip: 'cliTips',
      last_db: 'lastSelectedDb',
      custom_db: 'customDbName',
      search_tip: 'searchTips',
      connection_groups: 'connectionGroups',
    };

    return type ? typeMap[type] : typeMap;
  },
  initStorageKey(prefix, connectionName) {
    return `${prefix}_${connectionName}`;
  },
  getStorageKeyByName(type = 'cli_tip', connectionName = '') {
    return this.initStorageKey(this.getStorageKeyMap(type), connectionName);
  },
  hookAfterDelConnection(connection) {
    const connectionName = this.getConnectionName(connection);
    const types = Object.keys(this.getStorageKeyMap());

    const willRemovedKeys = [];

    for (const type of types) {
      willRemovedKeys.push(this.getStorageKeyByName(type, connectionName));
    }

    willRemovedKeys.forEach(k => localStorage.removeItem(k));
  },
};
