<template>
  <div class="connection-profile-form">
    <el-form v-if="type === 'ssh'" label-position='top' label-width="90px">
      <!-- host and port -->
      <el-row :gutter=20>
        <el-col :span=12>
          <el-form-item :label="$t('message.host')" required>
            <el-input v-model.trim="options.host"></el-input>
          </el-form-item>
        </el-col>

        <el-col :span=12>
          <el-form-item :label="$t('message.port')" required>
            <el-input type="number" min="1" max="65535" v-model="options.port"></el-input>
          </el-form-item>
        </el-col>
      </el-row>

      <!-- username and timeout -->
      <el-row :gutter=20>
        <el-col :span=12>
          <el-form-item :label="$t('message.username')" required>
            <el-input v-model.trim="options.username"></el-input>
          </el-form-item>
        </el-col>

        <el-col :span=12>
          <el-form-item :label="$t('message.timeout')">
            <el-input type="number" min="1" v-model="options.timeout">
              <span slot="append">s</span>
            </el-input>
          </el-form-item>
        </el-col>
      </el-row>

      <!-- auth methods -->
      <div class="ssh-auth-section">
        <el-form-item :label="$t('message.ssh_auth')">
          <el-radio-group v-model="options.authType" class="ssh-auth-type">
            <el-radio label="privatekey">{{ $t('message.private_key') }}</el-radio>
            <el-radio label="password">{{ $t('message.password') }}</el-radio>
            <el-radio label="agent">{{ $t('message.ssh_agent') }}</el-radio>
          </el-radio-group>
        </el-form-item>

        <el-row :gutter=20>
          <!-- ssh agent -->
          <el-col v-if="options.authType === 'agent'" :span=12>
            <el-form-item :label="$t('message.ssh_agent_path')">
              <el-input
                v-model="options.agentPath"
                :placeholder="$t('message.ssh_agent_path_placeholder')">
              </el-input>
            </el-form-item>
          </el-col>
          <!-- private key -->
          <template v-else-if="options.authType === 'privatekey'">
            <el-col :span=12>
              <el-form-item :label="$t('message.private_key')">
                <FileInput
                  :file.sync='options.privatekey'
                  :bookmark.sync='options.privatekeybookmark'
                  placeholder='SSH Private Key'>
                </FileInput>
              </el-form-item>
            </el-col>

            <el-col :span=12>
              <el-form-item label="Passphrase">
                <InputPassword v-model="options.passphrase" placeholder="Passphrase" />
              </el-form-item>
            </el-col>
          </template>
          <!-- password -->
          <el-col v-else :span=12>
            <el-form-item :label="$t('message.password')">
              <InputPassword v-model="options.password" placeholder="SSH Password"></InputPassword>
            </el-form-item>
          </el-col>
        </el-row>
      </div>
    </el-form>

    <el-form v-else label-position='top' label-width="90px">
      <!-- private key and cert -->
      <el-row :gutter=20>
        <el-col :span=12>
          <el-form-item :label="$t('message.private_key')">
            <FileInput
              :file.sync='options.key'
              :bookmark.sync='options.keybookmark'
              placeholder='Private Key Pem (key)'>
            </FileInput>
          </el-form-item>
        </el-col>

        <el-col :span=12>
          <el-form-item :label="$t('message.client_certificate')">
            <FileInput
              :file.sync='options.cert'
              :bookmark.sync='options.certbookmark'
              placeholder='Client Certificate PEM (cert)'>
            </FileInput>
          </el-form-item>
        </el-col>
      </el-row>

      <!-- ca and sni -->
      <el-row :gutter=20>
        <el-col :span=12>
          <el-form-item :label="$t('message.ca_certificate')">
            <FileInput
              :file.sync='options.ca'
              :bookmark.sync='options.cabookmark'
              placeholder='Certificate Authority (CA)'>
            </FileInput>
          </el-form-item>
        </el-col>

        <el-col :span=12>
          <el-form-item label="SNI">
            <el-input v-model.trim="options.servername" placeholder='SNI Servername'></el-input>
          </el-form-item>
        </el-col>
      </el-row>
      <el-checkbox v-model="options.verifyServer">
        {{ $t('message.verify_tls_server') }}
      </el-checkbox>
    </el-form>
  </div>
</template>

<script>
import FileInput from './FileInput.vue';
import InputPassword from './InputPassword.vue';

export default {
  components: { FileInput, InputPassword },
  props: {
    type: { type: String, required: true },
    options: { type: Object, required: true },
  },
};
</script>

<style>
  /* ssh tab */
  .connection-profile-form .ssh-auth-section {
    margin-top: 4px;
    padding-top: 12px;
    border-top: 1px dashed #dcdfe6;
  }
  .dark-mode .connection-profile-form .ssh-auth-section {
    border-top-color: #416586;
  }
  .connection-profile-form .ssh-auth-section .el-form-item {
    margin-bottom: 12px;
  }
  .connection-profile-form .ssh-auth-type .el-radio {
    margin-right: 24px;
  }
  .connection-profile-form .ssh-auth-type .el-radio:last-child {
    margin-right: 0;
  }
</style>
