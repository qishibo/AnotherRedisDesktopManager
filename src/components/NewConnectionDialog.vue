<template>
  <el-dialog
    :title="dialogTitle" :visible.sync="dialogVisible"
    append-to-body :close-on-click-modal="false"
    class="new-connection-dailog" width="90%" top="6vh">
    <el-tabs v-model="activeTab" class="connection-tabs">
      <!-- General tab -->
      <el-tab-pane :label="$t('message.common_settings')" name="general">
        <el-form label-position="top" label-width="90px">
          <!-- connection name and host/port -->
          <el-row :gutter=20>
            <el-col :span=12>
              <el-form-item :label="$t('message.connection_name')">
                <el-input v-model="connection.name"></el-input>
              </el-form-item>
            </el-col>

            <el-col :span=12>
              <el-form-item required>
                <span slot="label">
                  {{ $t('message.host') }} / {{ $t('message.port') }}
                </span>
                <div class="host-port-row">
                  <el-input
                    v-model="connection.host"
                    class="host-input"
                    placeholder="127.0.0.1">
                  </el-input>
                  <el-input
                    type="number"
                    v-model="connection.port"
                    class="port-input"
                    placeholder="6379">
                  </el-input>
                </div>
              </el-form-item>
            </el-col>
          </el-row>

          <!-- password and username -->
          <el-row :gutter=20>
            <el-col :span=12>
              <el-form-item :label="$t('message.password')">
                <InputPassword v-model="connection.auth" :hidepass="editMode" placeholder="Auth"></InputPassword>
              </el-form-item>
            </el-col>

            <el-col :span=12>
              <el-form-item :label="$t('message.username')">
                <el-input v-model="connection.username" placeholder='ACL in Redis >= 6.0'></el-input>
              </el-form-item>
            </el-col>
          </el-row>

          <!-- separator and group -->
          <el-row :gutter=20>
            <el-col :span=12>
              <el-form-item>
                <span slot="label">
                  {{ $t('message.separator') }}
                  <el-popover trigger="hover" :tabindex="-1">
                    <i slot="reference" class="el-icon-question"></i>
                    {{ $t('message.separator_tip') }}
                  </el-popover>
                </span>
                <el-input v-model="connection.separator" placeholder='Empty To Disable Tree View'></el-input>
              </el-form-item>
            </el-col>

            <el-col :span=12>
              <el-form-item :label="$t('message.group')">
                <GroupSelect v-model="connection.groupId"></GroupSelect>
              </el-form-item>
            </el-col>
          </el-row>

          <!-- other connection options -->
          <el-row type="flex" align="top" class="connection-options-row">
            <!-- readonly switch -->
            <el-form-item>
              <span slot="label">
                {{ $t('message.readonly') }}
                <el-popover trigger="hover" :tabindex="-1">
                  <i slot="reference" class="el-icon-question"></i>
                  {{ $t('message.connection_readonly') }}
                </el-popover>
              </span>
              <el-switch v-model="connection.connectionReadOnly"></el-switch>
            </el-form-item>
            <!-- option divider -->
            <span class="connection-option-divider"></span>
            <!-- mark color -->
            <el-form-item :label="$t('message.mark_color')">
              <MarkColorSelect v-model="connection.color"></MarkColorSelect>
            </el-form-item>
          </el-row>
        </el-form>
      </el-tab-pane>

      <!-- Independent SSH and TLS/SSL profiles -->
      <el-tab-pane v-for="type in profileTypes" :key="type" :name="type">
        <span slot="label" class="connection-tab-label">
          {{ type === 'ssh' ? 'SSH' : 'TLS/SSL' }}
          <sup v-if="enabled[type]" class="tab-configured-mark">●</sup>
        </span>

        <div class="tab-enable-row">
          <span class="tab-enable-label">{{ $t('message.connection_enable') }}</span>
          <el-switch v-model="enabled[type]"></el-switch>
          <div v-if="dialogVisible && enabled[type]" class="profile-toolbar">
            <el-select
              v-model="connection[type + 'ProfileId']"
              :placeholder="$t('message.profile_local')" filterable>
              <el-option value="" :label="$t('message.profile_local')"></el-option>
              <el-option
                v-for="profile in profiles.filter(item => item.type === type)"
                :key="profile.id" :value="profile.id" :label="profile.name">
              </el-option>
            </el-select>
            <el-button icon="el-icon-edit" @click="openProfiles(type)">
              {{ $t(selectedProfile(type) ? 'message.profile_edit' : 'message.profile_save_as') }}
            </el-button>
            <SSHTestButton
              v-if="type === 'ssh' && activeOptions(type)" :options="activeOptions(type)" />
          </div>
        </div>

        <template v-if="dialogVisible && enabled[type]">
          <template v-if="connection[type + 'ProfileId']">
            <p v-if="!selectedProfile(type)" class="tab-conflict-hint">
              {{ $t('message.profile_missing') }}
            </p>
            <dl v-else class="profile-summary">
              <template v-for="row in profileSummary(type)">
                <dt :key="row[0]">{{ row[0] }}</dt>
                <dd :key="row[0] + '-value'">{{ row[1] || '—' }}</dd>
              </template>
            </dl>
          </template>
          <template v-else>
            <p v-if="type === 'ssl'" class="tab-faq">{{ $t('message.ssl_faq') }}</p>
            <ConnectionProfileForm :type="type" :options="activeOptions(type)" />
          </template>
        </template>
        <p v-else-if="type === 'ssl'" class="tab-faq">{{ $t('message.ssl_faq') }}</p>
      </el-tab-pane>

      <!-- Cluster tab -->
      <el-tab-pane name="cluster">
        <span slot="label" class="connection-tab-label">
          Cluster
          <sup v-if="connection.cluster" class="tab-configured-mark">●</sup>
        </span>

        <div class="tab-enable-row">
          <span class="tab-enable-label">{{ $t('message.connection_enable') }}</span>
          <el-switch
            v-model="connection.cluster"
            :disabled="sentinelOptionsShow">
          </el-switch>
          <span v-if="sentinelOptionsShow" class="tab-conflict-hint">{{ $t('message.sentinel_cluster_conflict') }}</span>
        </div>

        <p class="tab-faq">{{ $t('message.cluster_faq') }}</p>
      </el-tab-pane>

      <!-- Sentinel tab -->
      <el-tab-pane name="sentinel">
        <span slot="label" class="connection-tab-label">
          Sentinel
          <sup v-if="sentinelOptionsShow" class="tab-configured-mark">●</sup>
        </span>

        <div class="tab-enable-row">
          <span class="tab-enable-label">{{ $t('message.connection_enable') }}</span>
          <el-switch
            v-model="sentinelOptionsShow"
            :disabled="connection.cluster">
          </el-switch>
          <span v-if="connection.cluster" class="tab-conflict-hint">{{ $t('message.sentinel_cluster_conflict') }}</span>
        </div>

        <p class="tab-faq">{{ $t('message.sentinel_faq') }}</p>

        <el-form v-if="sentinelOptionsShow" label-position='top' label-width="90px">
          <el-row :gutter=20>
            <el-col :span=12>
              <el-form-item :label="$t('message.redis_node_password')">
                <InputPassword v-model="connection.sentinelOptions.nodePassword" placeholder='Redis Node Password'></InputPassword>
              </el-form-item>
            </el-col>

            <el-col :span=12>
              <el-form-item :label="$t('message.master_group_name')" required>
                <el-input v-model="connection.sentinelOptions.masterName" placeholder='Master Group Name'></el-input>
              </el-form-item>
            </el-col>
          </el-row>
        </el-form>
      </el-tab-pane>
    </el-tabs>

    <ConnectionProfileDialog
      v-if="dialogVisible" ref="profiles" @saved="selectProfile" @deleted="profileDeleted" />

    <!-- footer operate btn -->
    <div slot="footer" class="dialog-footer">
      <el-button :loading="!!testController" @click="testConnection">{{ $t('message.test_connection') }}</el-button>
      <el-button @click="dialogVisible = false">{{ $t('el.messagebox.cancel') }}</el-button>
      <el-button type="primary" @click="editConnection">{{ $t('el.messagebox.confirm') }}</el-button>
    </div>

  </el-dialog>
</template>

<script type="text/javascript">
import storage, { profileTypes } from '../storage';
import {
  createOptions, getSSHAuthType, activeSSHOptions, invalidSSHField,
} from '../connectionOptions';
import redisClient from '../redisClient';
import ConnectionProfileForm from './ConnectionProfileForm.vue';
import ConnectionProfileDialog from './ConnectionProfileDialog.vue';
import SSHTestButton from './SSHTestButton.vue';
import InputPassword from './InputPassword.vue';
import MarkColorSelect from './MarkColorSelect.vue';
import GroupSelect from './GroupSelect.vue';

function connectionDraft(config = {}) {
  return {
    host: '',
    port: '',
    auth: '',
    username: '',
    name: '',
    separator: ':',
    cluster: false,
    connectionReadOnly: false,
    groupId: null,
    color: '',
    sshProfileId: '',
    sslProfileId: '',
    ...config,
    sshOptions: createOptions('ssh', config.sshOptions),
    sslOptions: createOptions('ssl', config.sslOptions),
    sentinelOptions: { masterName: 'mymaster', nodePassword: '', ...config.sentinelOptions },
  };
}

export default {
  data() {
    return {
      dialogVisible: false,
      testController: null,
      connection: connectionDraft(),
      activeTab: 'general',
      enabled: { ssh: false, ssl: false },
      profileTypes,
      profiles: [],
      sentinelOptionsShow: false,
    };
  },
  components: {
    ConnectionProfileForm,
    ConnectionProfileDialog,
    SSHTestButton,
    InputPassword,
    MarkColorSelect,
    GroupSelect,
  },
  props: {
    config: {
      default: () => ({}),
    },
    editMode: {
      default: false,
    },
  },
  computed: {
    dialogTitle() {
      return this.editMode ? this.$t('message.edit_connection')
        : this.$t('message.new_connection');
    },
  },
  watch: {
    connection: { deep: true, handler: 'cancelTest' },
    enabled: { deep: true, handler: 'cancelTest' },
    sentinelOptionsShow: 'cancelTest',
    // Saving a shared profile reloads its options without changing the selected ID.
    profiles: 'cancelTest',
    dialogVisible(visible) {
      if (!visible) {
        this.cancelTest();
        this.profiles = [];
      }
    },
  },
  methods: {
    show() {
      this.dialogVisible = true;
      this.activeTab = 'general';
      const config = this.editMode ? this.config : {};
      this.connection = connectionDraft(config);
      this.profiles = storage.getConnectionProfiles();
      profileTypes.forEach((type) => {
        this.enabled[type] = !!(config[`${type}Options`] || config[`${type}ProfileId`]);
      });
      this.sentinelOptionsShow = !!config.sentinelOptions;
    },
    selectedProfile(type) {
      const id = this.connection[`${type}ProfileId`];
      return this.profiles.find(profile => profile.type === type && profile.id === id);
    },
    activeOptions(type) {
      if (!this.connection[`${type}ProfileId`]) {
        return this.connection[`${type}Options`];
      }
      const profile = this.selectedProfile(type);
      return profile && profile.options;
    },
    profileSummary(type) {
      const options = this.activeOptions(type);
      if (type === 'ssh') {
        const auth = { privatekey: 'private_key', password: 'password', agent: 'ssh_agent' };
        return [
          ['SSH', `${options.username}@${options.host}:${options.port}`],
          [this.$t('message.ssh_auth'), this.$t(`message.${auth[getSSHAuthType(options)]}`)],
          [this.$t('message.timeout'), `${options.timeout || 30} s`],
        ];
      }
      return [
        [this.$t('message.ca_certificate'), options.ca],
        [this.$t('message.client_certificate'), options.cert],
        ['SNI', options.servername],
        [this.$t('message.verify_tls_server'), options.verifyServer ? '✓' : '✕'],
      ];
    },
    openProfiles(type) {
      this.$refs.profiles.show(type, this.selectedProfile(type), this.connection[`${type}Options`]);
    },
    selectProfile(profile) {
      this.profiles = storage.getConnectionProfiles();
      this.connection[`${profile.type}ProfileId`] = profile.id;
    },
    profileDeleted(profile) {
      this.profiles = storage.getConnectionProfiles();
      if (this.connection[`${profile.type}ProfileId`] === profile.id) {
        this.connection[`${profile.type}ProfileId`] = '';
      }
    },
    getConnectionConfig() {
      const config = { ...this.connection };
      config.host = config.host || '127.0.0.1';
      config.port = config.port || 6379;

      const missing = profileTypes.find(type => this.enabled[type]
        && config[`${type}ProfileId`] && !this.selectedProfile(type));
      if (missing) {
        this.activeTab = missing;
        this.$message.error(this.$t('message.profile_missing'));
        return false;
      }
      profileTypes.forEach((type) => {
        const id = `${type}ProfileId`;
        if (!this.enabled[type] || config[id]) {
          delete config[`${type}Options`];
        }
        if (!this.enabled[type] || !config[id]) {
          delete config[id];
        }
      });
      if (config.sshOptions) {
        const field = invalidSSHField(config.sshOptions);
        if (field) {
          this.$message.error(this.$t('message.invalid_ssh_field', { field: this.$t(`message.${field}`) }));
          this.activeTab = 'ssh';
          return false;
        }
        config.sshOptions = activeSSHOptions(config.sshOptions);
      }
      // sentinel check
      if (!this.sentinelOptionsShow) {
        delete config.sentinelOptions;
      } else if (!config.sentinelOptions.masterName) {
        this.$message.error(this.$t('message.field_required',
          { field: this.$t('message.master_group_name') }));
        this.activeTab = 'sentinel';
        return false;
      }

      return config;
    },
    editConnection() {
      const config = this.getConnectionConfig();
      if (!config) {
        return;
      }

      const oldKey = storage.getConnectionKey(this.config);
      storage.editConnectionByKey(config, oldKey);

      this.dialogVisible = false;
      this.$emit('editConnectionFinished', config);
    },
    cancelTest() {
      if (this.testController) {
        clearTimeout(this.testTimer);
        this.testController.abort();
        this.testController = null;
      }
    },
    async testConnection() {
      const config = this.getConnectionConfig();
      if (!config || this.testController) {
        return;
      }

      const controller = new AbortController();
      const { signal } = controller;
      this.testController = controller;
      const fail = (error) => {
        if (!signal.aborted) {
          this.cancelTest();
          this.$message.error(error.message || this.$t('message.test_connection_failed'));
        }
      };
      this.testTimer = setTimeout(() => {
        fail(new Error(this.$t('message.test_connection_timeout')));
      }, 5000);

      try {
        const client = await redisClient.connect(config, signal);
        if (signal.aborted) {
          client.disconnect();
          return;
        }
        signal.addEventListener('abort', () => client.disconnect());
        client.on('error', fail);
        await client.ping();
        if (!signal.aborted) {
          this.cancelTest();
          this.$message.success(this.$t('message.test_connection_success'));
        }
      } catch (error) {
        fail(error);
      }
    },
  },
  beforeDestroy() {
    this.cancelTest();
  },
};
</script>

<style type="text/css">
  /* dialog */
  .new-connection-dailog .el-dialog {
    max-width: 900px;
  }
  .new-connection-dailog .el-dialog__body {
    padding-top: 12px;
    padding-bottom: 12px;
  }
  .new-connection-dailog .connection-tabs {
    min-height: 300px;
  }

  /* tabs */
  .new-connection-dailog .connection-tab-label {
    display: inline-flex;
    align-items: center;
  }
  .new-connection-dailog .tab-configured-mark {
    color: #409eff;
    font-size: 10px;
    line-height: 1;
    margin-left: 4px;
  }
  .new-connection-dailog .tab-enable-row {
    display: flex;
    align-items: center;
    margin-bottom: 16px;
  }
  .new-connection-dailog .tab-enable-label {
    margin-right: 12px;
    color: #606266;
    font-size: 14px;
  }
  .dark-mode .new-connection-dailog .tab-enable-label {
    color: #bdc5ce;
  }
  .new-connection-dailog .tab-conflict-hint {
    margin-left: 12px;
    color: #e6a23c;
    font-size: 12px;
  }
  .new-connection-dailog .tab-faq {
    color: #909399;
    font-size: 13px;
  }

  .new-connection-dailog .profile-toolbar {
    display: flex;
    align-items: center;
    flex-wrap: wrap;
    flex: 1;
    gap: 10px;
    margin-left: 18px;
  }
  .new-connection-dailog .profile-toolbar .el-select {
    min-width: 180px;
    flex: 1;
  }
  .new-connection-dailog .profile-toolbar .el-button {
    margin-left: 0;
  }
  .new-connection-dailog .profile-summary {
    display: grid;
    grid-template-columns: auto 1fr;
    gap: 14px 24px;
    margin: 24px 0;
  }
  .new-connection-dailog .profile-summary dt {
    color: #909399;
  }
  .new-connection-dailog .profile-summary dd {
    margin: 0;
    overflow-wrap: anywhere;
  }

  /* general tab: host/port */
  .new-connection-dailog .host-port-row {
    display: flex;
    align-items: center;
    gap: 8px;
  }
  .new-connection-dailog .host-port-row .host-input {
    flex: 1;
    min-width: 0;
  }
  .new-connection-dailog .host-port-row .port-input {
    width: 100px;
    flex-shrink: 0;
  }

  /* general tab: readonly + mark color */
  .new-connection-dailog .connection-options-row > .el-form-item {
    margin-bottom: 0;
  }
  .new-connection-dailog .connection-option-divider {
    width: 1px;
    height: 20px;
    margin: 50px 16px 0;
    flex-shrink: 0;
    background: #dcdfe6;
  }
  .dark-mode .new-connection-dailog .connection-option-divider {
    background: #4a5c66;
  }
</style>
