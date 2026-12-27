import { once } from 'events';
import fs from 'fs';
import { isIP } from 'net';
import { checkServerIdentity } from 'tls';
import Redis from 'ioredis';
import vue from '@/main.js';
import { remote } from 'electron';
import { writeCMD } from '@/commands.js';
import storage from './storage';
import { connectSSH, getSSHClientOptions, getSSHConnector } from './connectionOptions';

const { sendCommand } = Redis.prototype;

// redis command log
Redis.prototype.sendCommand = function (...options) {
  const command = options[0];

  // readonly mode
  if (this.options.connectionReadOnly && writeCMD[command.name.toUpperCase()]) {
    command.reject(new Error('You are in readonly mode! Unable to execute write command!'));
    return command.promise;
  }

  // exec directly, without logs
  if (this.withoutLogging === true) {
    // invalid in next calling
    this.withoutLogging = false;
    return sendCommand.apply(this, options);
  }

  const start = performance.now();
  const response = sendCommand.apply(this, options);
  const cost = performance.now() - start;

  const record = {
    time: new Date(), connectionName: this.options.connectionName, command, cost,
  };
  vue.$bus.$emit('commandLog', record);

  return response;
};

// fix ioredis hgetall key has been toString()
Redis.Command.setReplyTransformer('hgetall', (result) => {
  const arr = [];
  for (let i = 0; i < result.length; i += 2) {
    arr.push([result[i], result[i + 1]]);
  }

  return arr;
});

export default {
  async connect(connection, signal) {
    const config = storage.resolveConnectionProfiles(connection);
    const { sshOptions, sentinelOptions, cluster } = config;
    const options = this.getRedisOptions(config);
    if (!sshOptions && sentinelOptions) {
      return new Redis({
        ...options,
        sentinels: [{ host: config.host, port: config.port }],
        sentinelPassword: config.auth,
        password: sentinelOptions.nodePassword,
        name: sentinelOptions.masterName,
        // Apply Redis TLS to data nodes only. Sentinel discovery stays plaintext.
        enableTLSForSentinelMode: !!options.tls,
      });
    }

    let ssh;
    try {
      if (sshOptions) {
        ssh = await connectSSH(getSSHClientOptions(sshOptions, this.getFileContent), signal);
        options.Connector = getSSHConnector(ssh);
        // SSH channels are streams. TCP options belong to the SSH socket.
        options.noDelay = false;
        options.keepAlive = null;
        if (sentinelOptions) {
          const [host, port] = await this.getSentinelMaster(options, sentinelOptions.masterName);
          Object.assign(options, { host, port, password: sentinelOptions.nodePassword });
        }
      }

      const client = cluster
        ? new Redis.Cluster([{ host: options.host, port: options.port }], {
          connectionName: options.connectionName,
          enableReadyCheck: false,
          slotsRefreshTimeout: 30000,
          redisOptions: options,
          // Preserve hostnames for remote DNS and TLS certificate verification.
          ...((ssh || options.tls) && { dnsLookup: (host, callback) => callback(null, host) }),
        })
        : new Redis(options);
      if (ssh) {
        client.once('end', () => ssh.end());
      }
      return client;
    } catch (error) {
      if (ssh) {
        ssh.destroy();
      }
      throw error;
    }
  },

  createScanStream(getClient, command, key, options) {
    // Keep the cursor and edited rows. Retry an interrupted page only if the client changed.
    const scan = (args, done) => {
      const client = getClient();
      client[command](args, (error, page) => {
        if (error && client !== getClient()) {
          scan(args, done);
        } else {
          done(error, page);
        }
      });
    };
    return new Redis.ScanStream({
      objectMode: true, key, command, redis: { [command]: scan }, ...options,
    });
  },

  async getSentinelMaster(options, masterName) {
    const sentinel = new Redis({
      ...options, db: 0, retryStrategy: null, commandTimeout: options.connectTimeout,
    });
    try {
      await once(sentinel, 'ready');
      const reply = await sentinel.call('sentinel', 'get-master-addr-by-name', masterName);
      if (!reply) {
        throw new Error(`Master name "${masterName}" not found`);
      }
      return reply;
    } finally {
      sentinel.disconnect();
    }
  },

  getRedisOptions(config) {
    const { host, port, auth } = config;
    return {
      // add additional host+port to options for "::1"
      host,
      port,
      family: 0,

      connectTimeout: 30000,
      // The owning client handles 'end'. A failed replacement must not close the live session.
      retryStrategy: times => (times < 3 ? times * 200 : false),
      enableReadyCheck: false,
      connectionName: config.connectionName ? config.connectionName : null,
      password: auth,
      db: config.db ? config.db : undefined,
      // ACL support
      username: config.username ? config.username : undefined,
      tls: config.sslOptions ? this.getTLSOptions(config.sslOptions) : undefined,
      connectionReadOnly: config.connectionReadOnly ? true : undefined,
      // return int as string to avoid big number issues
      stringNumbers: true,
    };
  },

  getTLSOptions(options) {
    const host = options.servername;
    const tls = {
      ca: this.getFileContent(options.ca, options.cabookmark),
      key: this.getFileContent(options.key, options.keybookmark),
      cert: this.getFileContent(options.cert, options.certbookmark),

      servername: host && !isIP(host) ? host : undefined,
      rejectUnauthorized: !!options.verifyServer,
    };
    if (host && isIP(host)) {
      tls.checkServerIdentity = (_, cert) => checkServerIdentity(host, cert);
    }
    return tls;
  },

  getFileContent(file, bookmark = '') {
    if (!file) {
      return undefined;
    }

    let stopAccess;
    try {
      if (bookmark) {
        stopAccess = remote.app.startAccessingSecurityScopedResource(bookmark);
      }
      return fs.readFileSync(file);
    } catch (e) {
      throw new Error(`${vue.$t('message.key_no_permission')} [${e.message}]`);
    } finally {
      if (stopAccess) {
        stopAccess();
      }
    }
  },
};
