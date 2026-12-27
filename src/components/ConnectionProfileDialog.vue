<template>
  <el-dialog
    :title="$t('message.shared_profiles') + ' · ' + (type === 'ssh' ? 'SSH' : 'TLS/SSL')"
    :visible.sync="visible"
    :close-on-click-modal="false"
    custom-class="connection-profile-dialog"
    append-to-body width="90%" top="6vh"
    @closed="reset">
    <div v-if="visible" class="profile-layout">
      <div class="profile-list">
        <el-button icon="el-icon-plus" @click="edit()">{{ $t('message.new') }}</el-button>
        <button
          v-for="profile in profiles"
          :key="profile.id"
          type="button"
          class="profile-item"
          :class="{ selected: draft.id === profile.id }"
          :title="profile.name"
          @click="edit(profile)">
          {{ profile.name }}
        </button>
      </div>

      <div class="profile-editor">
        <el-form label-position="top" @submit.native.prevent="save">
          <el-form-item :label="$t('message.profile_name')" required>
            <el-input v-model="draft.name" :placeholder="$t('message.profile_name')"></el-input>
          </el-form-item>
        </el-form>
        <ConnectionProfileForm :key="draft.id" :type="type" :options="draft.options" />
        <p v-if="usage.length" class="profile-usage" :title="usage.join(', ')">
          <i class="el-icon-info"></i>
          {{ $t(type === 'ssh' ? 'message.ssh_profile_usage' : 'message.profile_usage',
            { count: usage.length }) }}
        </p>
      </div>
    </div>

    <div slot="footer" class="dialog-footer">
      <el-button
        v-if="draft && draft.id" class="profile-delete" type="danger" plain
        :disabled="!!usage.length" icon="el-icon-delete" @click="remove">
        {{ $t('el.upload.delete') }}
      </el-button>
      <SSHTestButton v-if="visible && type === 'ssh'" :options="draft.options" />
      <el-button @click="visible = false">{{ $t('el.messagebox.cancel') }}</el-button>
      <el-button type="primary" @click="save">{{ $t('message.save') }}</el-button>
    </div>
  </el-dialog>
</template>

<script>
import storage from '../storage';
import { createOptions, activeSSHOptions, invalidSSHField } from '../connectionOptions';
import ConnectionProfileForm from './ConnectionProfileForm.vue';
import SSHTestButton from './SSHTestButton.vue';

export default {
  components: { ConnectionProfileForm, SSHTestButton },
  data() {
    return {
      type: 'ssh',
      visible: false,
      profiles: [],
      draft: null,
      usage: [],
    };
  },
  methods: {
    show(type, selected, initialOptions) {
      this.type = type;
      this.profiles = storage.getConnectionProfiles().filter(item => item.type === type);
      this.edit(initialOptions ? selected : this.profiles[0], initialOptions);
      this.visible = true;
    },
    edit(profile, initialOptions) {
      this.draft = {
        type: this.type,
        id: profile ? profile.id : '',
        name: profile ? profile.name : '',
        options: createOptions(this.type, profile ? profile.options : initialOptions),
      };
      this.usage = profile
        ? storage.getProfileConnections(profile).map(item => storage.getConnectionName(item)) : [];
    },
    reset() {
      this.profiles = [];
      this.draft = null;
      this.usage = [];
    },
    save() {
      const { options, name } = this.draft;
      if (!name.trim()) {
        this.$message.error(this.$t('message.field_required', { field: this.$t('message.profile_name') }));
        return;
      }
      if (this.type === 'ssh') {
        const field = invalidSSHField(options);
        if (field) {
          this.$message.error(this.$t('message.invalid_ssh_field', { field: this.$t(`message.${field}`) }));
          return;
        }
      }

      const previous = this.profiles.find(item => item.id === this.draft.id);
      const profile = storage.saveConnectionProfile({
        ...this.draft,
        options: this.type === 'ssh' ? activeSSHOptions(options) : options,
      });
      if (!profile) {
        this.$message.error(this.$t('message.profile_exists'));
        return;
      }
      if (previous && this.type === 'ssh' && profile.options.authType === 'password'
        && previous.options.password !== profile.options.password) {
        this.$bus.$emit('sshPasswordChanged', profile.id);
      }
      this.$emit('saved', profile);
      this.visible = false;
      this.$message.success(this.$t(this.draft.id ? 'message.modify_success' : 'message.add_success'));
    },
    remove() {
      const { id, type, name } = this.draft;
      this.$confirm(this.$t('message.profile_delete_confirm', { name }), { type: 'warning' }).then(() => {
        if (!storage.deleteConnectionProfile({ id, type })) {
          this.$message.error(this.$t('message.delete_failed'));
          return;
        }
        this.$emit('deleted', { id, type });
        this.visible = false;
        this.$message.success(this.$t('message.delete_success'));
      }).catch(() => {});
    },
  },
};
</script>

<style>
  .connection-profile-dialog {
    max-width: 860px;
  }
  .connection-profile-dialog .el-dialog__body {
    padding: 12px 20px;
  }
  .connection-profile-dialog .profile-layout {
    display: flex;
    gap: 24px;
  }
  .connection-profile-dialog .profile-list {
    width: 24%;
    max-height: 440px;
    overflow-y: auto;
  }
  .connection-profile-dialog .profile-list .el-button {
    margin-bottom: 8px;
    width: 100%;
  }
  .connection-profile-dialog .profile-item {
    display: block;
    width: 100%;
    padding: 10px;
    text-align: left;
    border: 0;
    border-radius: 4px;
    color: inherit;
    font: inherit;
    background: transparent;
    cursor: pointer;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .connection-profile-dialog .profile-item:hover,
  .connection-profile-dialog .profile-item.selected {
    background: rgba(64, 158, 255, .12);
    color: #409eff;
  }
  .connection-profile-dialog .profile-editor {
    flex: 1;
    min-width: 0;
  }
  .connection-profile-dialog .el-form-item {
    margin-bottom: 12px;
  }
  .connection-profile-dialog .profile-usage {
    margin: 8px 0 0;
    font-size: 13px;
  }
  .connection-profile-dialog .profile-delete {
    float: left;
  }
</style>
