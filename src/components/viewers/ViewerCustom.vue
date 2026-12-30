<template>
  <JsonEditor ref='editor' :content='newContent' class='viewer-custom-editor'>
    <p :title="fullCommand" class="command-preview">
      <el-button size="mini" class="viewer-custom-copy-raw"
        :title='$t("message.copy")' icon="el-icon-document" type="text"
        @click="$util.copyToClipboard(fullCommand)">
      </el-button>
      {{ previewCommand }}
    </p>
  </JsonEditor>
</template>

<script type="text/javascript">
import storage from '@/storage';
import shell from 'child_process';
import JsonEditor from '@/components/JsonEditor';
import { ipcRenderer } from 'electron';
import splitParams from '@/splitParams';

export default {
  data() {
    return {
      execResult: '',
      fullCommand: '',
      previewCommand: '',
      previewContentMax: 50,
      // hex str is about 2 times of real size
      writeHexFileSize: 8000,
    };
  },
  components: { JsonEditor },
  props: ['content', 'name', 'dataMap', 'redisKey'],
  computed: {
    newContent() {
      if (this.$util.isJson(this.execResult)) {
        return JSON.parse(this.execResult);
      }

      return this.execResult;
    },
  },
  watch: {
    content() {
      this.execCommand();
    },
  },
  methods: {
    getCommand() {
      const formatter = storage.getCustomFormatter(this.name);

      if (!formatter) {
        return false;
      }

      const { command } = formatter;
      const { params } = formatter;
      // split params into argv tokens
      const args = this.replaceTemplate(params);

      return { command, args };
    },
    replaceTemplate(params) {
      const args = splitParams(params);
      if (!args.length) {
        return args;
      }

      const dataMap = this.dataMap ? this.dataMap : {};
      const mapObj = {
        '{KEY}': this.redisKey,
        // "{VALUE}": this.content,
        '{FIELD}': dataMap.key,
        '{SCORE}': dataMap.score,
        '{MEMBER}': dataMap.member,
      };

      const re = new RegExp(Object.keys(mapObj).join('|'), 'gi');
      return args.map(arg => arg.replace(re, matched => mapObj[matched]));
    },
    formatCommand(command, args) {
      // wrap with ", and escape " \ $ ` !
      return [command, ...args]
        .map(arg => `"${String(arg).replace(/(["\\$`!])/g, '\\$&')}"`)
        .join(' ');
    },
    execCommand() {
      if (!this.content || !this.content.length) {
        return this.execResult = '';
      }

      const cmd = this.getCommand();

      if (!cmd) {
        return this.execResult = 'Command Error, Check Config!';
      }

      const { command, args } = cmd;
      const hexStr = this.content.toString('hex');

      let fullArgs = args.map(arg => arg.replace(
        '{VALUE}',
        this.content,
      ));
      let previewArgs = args.map(arg => arg.replace(
        '{VALUE}',
        this.$util.cutString(this.content.toString(), this.previewContentMax),
      ));

      // if content is too long, write to file simultaneously
      if (hexStr.length > this.writeHexFileSize) {
        ipcRenderer.invoke('getTempPath').then((reply) => {
          // target file name
          const fileName = `ardm_cv_${this.redisKey.toString('hex')}`;
          const filePath = require('path').join(reply, fileName);

          require('fs').writeFile(filePath, hexStr, (err) => {
            if (err) {
              return this.$message.error(err);
            }

            fullArgs = fullArgs.map(arg => arg
              .replace('{HEX_FILE}', filePath)
              .replace('{HEX}', '<Use {HEX_FILE} Instead!>'));
            previewArgs = previewArgs.map(arg => arg
              .replace('{HEX_FILE}', filePath)
              .replace('{HEX}', '<Use {HEX_FILE} Instead!>'));
            this.fullCommand = this.formatCommand(command, fullArgs);
            this.previewCommand = this.formatCommand(command, previewArgs);

            this.exec(command, fullArgs);
          });
        });
      }
      // common value shorter than max size
      else {
        fullArgs = fullArgs.map(arg => arg
          .replace('{HEX}', hexStr)
          .replace('{HEX_FILE}', '<Use {HEX} Instead!>'));
        previewArgs = previewArgs.map(arg => arg
          .replace('{HEX}', this.$util.cutString(hexStr, this.previewContentMax))
          .replace('{HEX_FILE}', '<Use {HEX} Instead!>'));
        this.fullCommand = this.formatCommand(command, fullArgs);
        this.previewCommand = this.formatCommand(command, previewArgs);

        this.exec(command, fullArgs);
      }
    },
    exec(command, args) {
      try {
        shell.execFile(command, args, (error, stdout, stderr) => {
          if (error || stderr) {
            this.execResult = error ? error.message : stderr;
          } else {
            this.execResult = stdout.trim();
          }
        });
      } catch (e) {
        return this.execResult = e.message;
      }
    },
  },
  mounted() {
    this.execCommand();
  },
};
</script>

<style type="text/css">
.text-formated-container .command-preview {
  color: #9798a7;
  word-break: break-all;
  height: 40px;
  overflow-y: auto;
  line-height: 20px;
  margin-bottom: 2px;
}
/*copy raw command btn*/
.text-formated-container .command-preview .viewer-custom-copy-raw {
  padding: 0;
}

/*make monaco less height in custom viewer*/
.key-content-string .text-formated-container.viewer-custom-editor .monaco-editor-con {
  height: calc(100vh - 331px);
/*  min-height: 50px;*/
}
</style>
