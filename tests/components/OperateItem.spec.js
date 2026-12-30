import Vue from 'vue';
import OperateItem from '../../src/components/OperateItem.vue';

async function loadDatabases(keyspace, count) {
  const client = {
    config: count
      ? jest.fn().mockResolvedValue(['databases', String(count)])
      : jest.fn().mockRejectedValue(new Error('CONFIG unavailable')),
    info: jest.fn().mockResolvedValue(`# Keyspace\r\n${keyspace}\r\n`),
  };
  const vm = new Vue({
    ...OperateItem,
    propsData: { client },
    beforeCreate() {
      this.$bus = new Vue();
    },
  });
  vm.initDatabaseSelect();
  await new Promise(resolve => setTimeout(resolve, 0));
  return vm;
}

describe('OperateItem database selector', () => {
  it.each([15, 16, 17])('includes DB%i when CONFIG is unavailable', async (index) => {
    const vm = await loadDatabases(`db${index}:keys=2,expires=0`);
    expect(vm.dbsCopy).toHaveLength(index + 1);
    expect(vm.dbsCopy[index]).toBe(index);
    expect(vm.dbKeysCount[index]).toBe('2');
  });

  it('includes the last database when Redis 8 reports Keysizes after Keyspace', async () => {
    const vm = await loadDatabases([
      'db2:keys=1,expires=0,avg_ttl=0,subexpiry=0',
      'db18:keys=3,expires=0,avg_ttl=0,subexpiry=0',
      '',
      '# Keysizes',
      'db2_distrib_strings_sizes:1=1',
      'db18_distrib_strings_sizes:2=1,4=2',
    ].join('\r\n'));
    expect(vm.dbsCopy).toHaveLength(19);
    expect(vm.dbsCopy[18]).toBe(18);
    expect(vm.dbKeysCount).toEqual({ 2: '1', 18: '3' });
  });

  it.each(['metric:1', 'db99:keys=1'])('ignores a later INFO section containing %s', async (line) => {
    const vm = await loadDatabases(`db17:keys=3\r\n\r\n# Other\r\n${line}`);
    expect(vm.dbsCopy).toHaveLength(18);
    expect(vm.dbKeysCount).toEqual({ 17: '3' });
  });

  it('keeps the fallback list when Keyspace is empty', async () => {
    const vm = await loadDatabases('');
    expect(vm.dbsCopy).toHaveLength(16);
    expect(vm.dbKeysCount).toEqual({});
  });

  it('keeps the configured database count when CONFIG succeeds', async () => {
    const vm = await loadDatabases('db18:keys=3', 32);
    expect(vm.dbsCopy).toHaveLength(32);
    expect(vm.dbKeysCount[18]).toBe('3');
  });

  it('does not expand the configured list when INFO reports DB33', async () => {
    const vm = await loadDatabases('db33:keys=3', 32);
    expect(vm.dbsCopy).toHaveLength(32);
    expect(vm.dbKeysCount[33]).toBe('3');
  });
});
