<template>
  <el-button :loading="!!controller" icon="el-icon-connection" @click="test">
    {{ $t('message.test_ssh') }}
  </el-button>
</template>

<script>
import { getSSHClientOptions, invalidSSHField, testSSH } from '../connectionOptions';
import redisClient from '../redisClient';

export default {
  props: {
    options: { type: Object, required: true },
  },
  data() {
    return { controller: null };
  },
  watch: {
    options: { deep: true, handler: 'cancel' },
  },
  beforeDestroy() {
    this.cancel();
  },
  methods: {
    cancel() {
      if (this.controller) {
        this.controller.abort();
        this.controller = null;
      }
    },
    async test() {
      const field = invalidSSHField(this.options);
      if (field) {
        this.$message.error(this.$t('message.invalid_ssh_field', { field: this.$t(`message.${field}`) }));
        return;
      }

      const controller = new AbortController();
      this.controller = controller;
      try {
        const config = getSSHClientOptions(this.options, redisClient.getFileContent);
        await testSSH(config, controller.signal);
        if (!controller.signal.aborted) {
          this.$message.success(this.$t('message.test_ssh_success'));
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          this.$message.error(`SSH: ${error.message}`);
        }
      } finally {
        if (this.controller === controller) {
          this.controller = null;
        }
      }
    },
  },
};
</script>
