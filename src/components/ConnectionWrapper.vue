<template>
  <el-menu
    ref="connectionMenu"
    :collapse-transition='false'
    :id="connectionAnchor"
    @open="openConnection()"
    class="connection-menu"
    active-text-color="#ffd04b">
    <el-submenu :index="config.connectionName">
      <!-- connection menu -->
      <ConnectionMenu
        slot="title"
        :config="config"
        :client='client'
        @refreshConnection='openConnection(false, true)'>
      </ConnectionMenu>

      <!-- db search operate -->
      <OperateItem
        ref='operateItem'
        :config="config"
        :client='client'>
      </OperateItem>

      <!-- key list -->
      <KeyList
        ref='keyList'
        :config="config"
        :globalSettings='globalSettings'
        :client='client'>
      </KeyList>
    </el-submenu>
  </el-menu>
</template>

<script type="text/javascript">
import { once } from 'events';
import redisClient from '@/redisClient.js';
import KeyList from '@/components/KeyList';
import OperateItem from '@/components/OperateItem';
import ConnectionMenu from '@/components/ConnectionMenu';

export default {
  data() {
    return {
      client: null,
      openCallbacks: [],
      pingTimer: null,
      pingInterval: 10000, // ms
    };
  },
  props: ['config', 'globalSettings', 'index'],
  components: { ConnectionMenu, OperateItem, KeyList },
  created() {
    this.$bus.$on('closeConnection', this.closeConnection);
    this.$bus.$on('openConnection', this.openByName);
    this.$bus.$on('sshPasswordChanged', this.reconnectSSH);
  },
  computed: {
    connectionAnchor() {
      return `connection-anchor-${this.config.connectionName}`;
    },
  },
  methods: {
    initShow() {
      this.$refs.operateItem.initShow();
      this.$refs.keyList.initShow();
    },
    openByName(name) {
      if (name && name === this.config.connectionName) {
        this.openConnection();
        this.$refs.connectionMenu.open(name);
      }
    },
    reconnectSSH(id) {
      if (this.config.sshProfileId === id && (this.client || this.pending)) {
        this.connect();
      }
    },
    openConnection(callback = false, forceOpen = false) {
      this.scrollToConnection();
      if (this.client) {
        if (forceOpen) {
          this.initShow();
        }
        if (callback) callback(this.client);
        return;
      }
      if (callback) this.openCallbacks.push(callback);
      if (!this.pending) {
        const db = parseInt(localStorage.getItem(`lastSelectedDb_${this.config.connectionName}`), 10);
        this.$refs.operateItem.setDb(db > 0 ? db : 0);
        this.$refs.operateItem.searchIcon = 'el-icon-loading';
        this.connect();
      }
    },
    async connect() {
      // Keep the current session alive until its replacement is ready.
      if (this.pending) {
        this.pending.abort();
      }
      const controller = new AbortController();
      const { signal } = controller;
      this.pending = controller;
      const { operateItem } = this.$refs;
      const previous = this.client;
      const config = { ...this.config, db: previous ? 0 : operateItem.selectedDbIndex };
      const fail = (error) => {
        if (signal.aborted) {
          return;
        }
        const message = `${config.connectionName}: ${error.message}`;
        this.$message.error({ message, customClass: 'redis-on-error-message' });
        if (this.pending === controller && this.client) {
          this.pending = null;
          controller.abort();
        } else {
          this.closeConnection(config.connectionName);
        }
      };
      let verificationTimer;
      try {
        const client = await redisClient.connect(config, signal);
        if (signal.aborted) {
          client.disconnect();
          return;
        }
        signal.addEventListener('abort', () => client.disconnect());
        client.on('error', fail);
        client.once('end', () => fail(new Error('Redis connection closed')));
        if (previous) {
          // The socket timeout ends before Redis replies to PING or SELECT.
          const { connectTimeout } = client.options.redisOptions || client.options;
          verificationTimer = setTimeout(() => {
            fail(new Error(this.$t('message.test_connection_timeout')));
          }, connectTimeout);
          // With enableReadyCheck off, ready can fire before Redis replies to AUTH.
          await client.ping();
          // The user can switch databases while either PING or SELECT is in flight.
          while (!signal.aborted && (client.options.db || 0) !== operateItem.selectedDbIndex) {
            const db = operateItem.selectedDbIndex;
            await client.select(db); // eslint-disable-line no-await-in-loop
            client.options.db = db;
          }
        } else if (client.status !== 'ready') {
          await once(client, 'ready');
        }
        if (signal.aborted) {
          return;
        }
        if (previous) {
          client.ardmInfo = previous.ardmInfo || {};
          this.$refs.keyList.resetKeyList();
          this.$bus.$emit('replaceClient', previous, client);
          this.controller.abort();
        } else {
          this.$bus.$emit('openStatus', client, config.connectionName);
          this.startPingInterval();
        }
        this.client = client;
        this.controller = controller;
        this.pending = null;
        this.$nextTick(this.initShow);
        this.openCallbacks.splice(0).forEach(open => open(client));
      } catch (error) {
        fail(error);
      } finally {
        clearTimeout(verificationTimer);
      }
    },
    closeConnection(connectionName) {
      // if connectionName is not passed, close all connections
      if (connectionName && (connectionName != this.config.connectionName)) {
        return;
      }

      this.$refs.connectionMenu
      && this.$refs.connectionMenu.close(this.config.connectionName);
      this.$bus.$emit('removeAllTab', connectionName);

      // clear ping interval
      clearInterval(this.pingTimer);
      this.openCallbacks = [];

      // reset operateItem items
      this.$refs.operateItem && this.$refs.operateItem.resetStatus();
      // reset keyList items
      this.$refs.keyList && this.$refs.keyList.resetKeyList(true);

      if (this.pending) {
        this.pending.abort();
        this.pending = null;
      }
      if (this.controller) {
        this.controller.abort();
        this.controller = null;
        this.client = null;
      }
    },
    startPingInterval() {
      this.pingTimer = setInterval(() => {
        this.client && this.client.ping().then((reply) => {}).catch((e) => {
          // this.$message.error('Ping Error: ' + e.message);
        });
      }, this.pingInterval);
    },
    setColor(color) {
      const ulDom = this.$refs.connectionMenu.$el;
      const className = 'menu-with-custom-color';

      if (!color) {
        ulDom.classList.remove(className);
        this.$el.style.removeProperty('--menu-color');
      } else {
        ulDom.classList.add(className);
        this.$el.style.setProperty('--menu-color', color);
      }
    },
    scrollToConnection() {
      this.$nextTick(() => {
        // 300ms after menu expand animination
        setTimeout(() => {
          const menu = this.$refs.connectionMenu;
          if (menu) {
            menu.$el.scrollIntoView({ behavior: 'smooth' });
          }
        }, 320);
      });
    },
  },
  watch: {
    'config.color'(color) {
      this.setColor(color);
    },
  },
  mounted() {
    this.setColor(this.config.color);
  },
  beforeDestroy() {
    this.$bus.$off('closeConnection', this.closeConnection);
    this.$bus.$off('openConnection', this.openByName);
    this.$bus.$off('sshPasswordChanged', this.reconnectSSH);
    this.closeConnection(this.config.connectionName);
  },
};
</script>

<style type="text/css">
  /*menu ul*/
  .connection-menu {
    margin-bottom: 8px;
    padding-right: 6px;
    border-right: 0;
  }

  .connection-menu.menu-with-custom-color li.el-submenu {
    border-left: 5px solid var(--menu-color);
    border-radius: 4px 0 0 4px;
    padding-left: 3px;
  }

  /*this error shows first*/
  .redis-on-error-message {
    z-index:9999 !important;
  }
</style>
