import Vue from 'vue';
import OperateItem from '../../src/components/OperateItem.vue';

const range = length => [...Array(length).keys()];

function createClient({ keyspace = '', info, count, configError } = {}) {
  return {
    config: count === undefined
      ? jest.fn().mockRejectedValue(configError || new Error('CONFIG unavailable'))
      : jest.fn().mockResolvedValue(['databases', String(count)]),
    info: jest.fn().mockResolvedValue(
      info !== undefined ? info : `# Keyspace\r\n${keyspace}\r\n`
    ),
  };
}

async function loadDatabases(options = {}) {
  const client = createClient(options);
  const vm = new Vue({
    ...OperateItem,
    propsData: { client },
    beforeCreate() {
      this.$bus = new Vue();
    },
  });
  vm.initDatabaseSelect();
  await new Promise(resolve => setTimeout(resolve, 0));
  return { vm, client };
}

describe('OperateItem initDatabaseSelect', () => {
  describe('CONFIG GET databases availability', () => {
    it('queries CONFIG GET databases before reading INFO', async () => {
      const { client } = await loadDatabases({ count: 16, keyspace: 'db0:keys=1' });
      expect(client.config).toHaveBeenCalledWith('get', 'databases');
      expect(client.info).toHaveBeenCalledTimes(1);
      expect(client.config.mock.invocationCallOrder[0])
        .toBeLessThan(client.info.mock.invocationCallOrder[0]);
    });

    it.each([
      ["ERR unknown command 'CONFIG'"],
      ["NOPERM this user has no permissions to run the 'config' command"],
      ['ERR unknown command `config`, with args beginning with: `get`, `databases`'],
    ])('falls back to 16 databases when CONFIG fails with %s', async (message) => {
      const { vm } = await loadDatabases({
        configError: new Error(message),
        keyspace: 'db0:keys=1',
      });
      expect(vm.dbsCopy).toEqual(range(16));
      expect(vm.dbKeysCount).toEqual({ 0: '1' });
    });

    it('keeps the 16-db fallback when CONFIG is disabled and Keyspace is empty', async () => {
      const { vm } = await loadDatabases({ keyspace: '' });
      expect(vm.dbsCopy).toEqual(range(16));
      expect(vm.dbKeysCount).toEqual({});
    });

    it.each([10, 16, 17, 20, 32])('uses databases=%i when CONFIG succeeds', async (count) => {
      const { vm } = await loadDatabases({ count, keyspace: '' });
      expect(vm.dbsCopy).toEqual(range(count));
      expect(vm.dbKeysCount).toEqual({});
    });
  });

  describe('Redis 8 # Keysizes section', () => {
    it('ignores Keysizes when it follows Keyspace', async () => {
      const { vm } = await loadDatabases({
        keyspace: [
          'db2:keys=1,expires=0,avg_ttl=0,subexpiry=0',
          'db18:keys=3,expires=0,avg_ttl=0,subexpiry=0',
          '',
          '# Keysizes',
          'db2_distrib_strings_sizes:1=1',
          'db18_distrib_strings_sizes:2=1,4=2',
        ].join('\r\n'),
      });
      expect(vm.dbsCopy).toEqual(range(19));
      expect(vm.dbKeysCount).toEqual({ 2: '1', 18: '3' });
    });

    it('ignores Keysizes when it directly follows Keyspace without a blank line', async () => {
      const { vm } = await loadDatabases({
        keyspace: [
          'db17:keys=3,expires=0,avg_ttl=0,subexpiry=0',
          '# Keysizes',
          'db17_distrib_hashes_sizes:8=4',
        ].join('\r\n'),
      });
      expect(vm.dbsCopy).toEqual(range(18));
      expect(vm.dbKeysCount).toEqual({ 17: '3' });
    });

    it('still parses Keyspace when Keysizes appears before it', async () => {
      const { vm } = await loadDatabases({
        info: [
          '# Keysizes',
          'db99_distrib_strings_sizes:1=9',
          '',
          '# Keyspace',
          'db17:keys=3',
          '',
        ].join('\r\n'),
      });
      expect(vm.dbsCopy).toEqual(range(18));
      expect(vm.dbKeysCount).toEqual({ 17: '3' });
    });

    it('keeps fallback databases when INFO has Keysizes but no Keyspace section', async () => {
      const { vm } = await loadDatabases({
        info: [
          '# Server',
          'redis_version:8.0.0',
          '',
          '# Keysizes',
          'db18_distrib_strings_sizes:2=1',
          '',
        ].join('\r\n'),
      });
      expect(vm.dbsCopy).toEqual(range(16));
      expect(vm.dbKeysCount).toEqual({});
    });

    it('does not expand a CONFIG-configured list because of Keysizes', async () => {
      const { vm } = await loadDatabases({
        count: 20,
        keyspace: [
          'db18:keys=3,expires=0,avg_ttl=0,subexpiry=0',
          '',
          '# Keysizes',
          'db18_distrib_strings_sizes:2=1,4=2',
        ].join('\r\n'),
      });
      expect(vm.dbsCopy).toEqual(range(20));
      expect(vm.dbKeysCount).toEqual({ 18: '3' });
    });

    it.each(['metric:1', 'db99:keys=1'])('ignores a later INFO section containing %s', async (line) => {
      const { vm } = await loadDatabases({
        keyspace: `db17:keys=3\r\n\r\n# Other\r\n${line}`,
      });
      expect(vm.dbsCopy).toEqual(range(18));
      expect(vm.dbKeysCount).toEqual({ 17: '3' });
    });
  });

  describe('configured databases overlapping with INFO Keyspace', () => {
    it.each([
      [10, 0, 10],
      [10, 9, 10],
      [10, 10, 10],
      [10, 18, 10],
      [16, 15, 16],
      [16, 16, 16],
      [16, 17, 16],
      [17, 16, 17],
      [17, 17, 17],
      [17, 20, 17],
      [20, 18, 20],
      [20, 19, 20],
      [20, 20, 20],
      [20, 33, 20],
      [32, 18, 32],
      [32, 33, 32],
    ])('databases=%i with INFO reporting db%i keeps %i entries', async (count, infoDb, expected) => {
      const { vm } = await loadDatabases({
        count,
        keyspace: `db${infoDb}:keys=3`,
      });
      expect(vm.dbsCopy).toEqual(range(expected));
      expect(vm.dbKeysCount).toEqual({ [infoDb]: '3' });
    });

    it('records every DB in Keyspace without expanding the configured list', async () => {
      const { vm } = await loadDatabases({
        count: 16,
        keyspace: 'db2:keys=1\r\ndb10:keys=2\r\ndb18:keys=3',
      });
      expect(vm.dbsCopy).toEqual(range(16));
      expect(vm.dbKeysCount).toEqual({ 2: '1', 10: '2', 18: '3' });
    });

    it('keeps 0-17 when databases=18 is configured but Keyspace only reaches db15', async () => {
      const { vm } = await loadDatabases({
        count: 18,
        keyspace: 'db2:keys=1\r\ndb15:keys=3',
      });
      expect(vm.dbsCopy).toEqual(range(18));
      expect(vm.dbKeysCount).toEqual({ 2: '1', 15: '3' });
    });

    it.each([
      [17, 15],
      [20, 15],
      [20, 10],
    ])('databases=%i with Keyspace only reaching db%i keeps the configured list', async (count, maxUsedDb) => {
      const { vm } = await loadDatabases({
        count,
        keyspace: `db2:keys=1\r\ndb${maxUsedDb}:keys=3`,
      });
      expect(vm.dbsCopy).toEqual(range(count));
      expect(vm.dbKeysCount).toEqual({ 2: '1', [maxUsedDb]: '3' });
    });
  });

  describe('CONFIG disabled fallback derived from INFO Keyspace', () => {
    it.each([
      [0, 16],
      [10, 16],
      [15, 16],
      [16, 17],
      [17, 18],
      [20, 21],
    ])('INFO reporting db%i yields %i databases', async (infoDb, expected) => {
      const { vm } = await loadDatabases({
        keyspace: `db${infoDb}:keys=2`,
      });
      expect(vm.dbsCopy).toEqual(range(expected));
      expect(vm.dbKeysCount).toEqual({ [infoDb]: '2' });
    });

    it('uses the last Keyspace entry to decide the upper bound', async () => {
      const { vm } = await loadDatabases({
        keyspace: 'db2:keys=1\r\ndb17:keys=3',
      });
      expect(vm.dbsCopy).toEqual(range(18));
      expect(vm.dbKeysCount).toEqual({ 2: '1', 17: '3' });
    });

    it('stays at 0-15 when INFO only reaches db15, even if more databases were configured', async () => {
      const { vm } = await loadDatabases({
        keyspace: 'db2:keys=1\r\ndb15:keys=3',
      });
      expect(vm.dbsCopy).toEqual(range(16));
      expect(vm.dbKeysCount).toEqual({ 2: '1', 15: '3' });
    });
  });
});
