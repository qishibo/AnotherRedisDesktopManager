import { once } from 'events';
import { isIP } from 'net';
import { connect as connectTLS } from 'tls';
import { promisify } from 'util';
import Redis from 'ioredis';
import ssh2 from 'ssh2';

export function getSSHAuthType(options) {
  if (options.authType) {
    return options.authType;
  }
  // Legacy connections have no authType.
  if (options.privatekey) {
    return 'privatekey';
  }
  if (options.password) {
    return 'password';
  }
  return options.agentPath ? 'agent' : 'privatekey';
}

export function createOptions(type, options) {
  if (type === 'ssl') {
    return {
      key: '',
      cert: '',
      ca: '',
      servername: '',
      // Preserve the verification policy of existing connections.
      verifyServer: !options,
      ...options,
    };
  }
  return {
    host: '',
    port: 22,
    username: '',
    timeout: 30,
    privatekey: '',
    passphrase: '',
    password: '',
    agentPath: '',
    ...options,
    authType: getSSHAuthType(options || {}),
  };
}

// Do not keep credentials from an inactive authentication method in a shared profile.
export function activeSSHOptions(options) {
  const result = { ...options, authType: getSSHAuthType(options) };
  if (result.authType !== 'privatekey') {
    delete result.privatekey;
    delete result.privatekeybookmark;
    delete result.passphrase;
  }
  if (result.authType !== 'agent') {
    delete result.agentPath;
  }
  if (result.authType !== 'password') {
    delete result.password;
  }
  return result;
}

export function invalidSSHField(options) {
  const port = Number(options.port);
  if (typeof options.host !== 'string' || !options.host.trim()) {
    return 'host';
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    return 'port';
  }
  if (typeof options.username !== 'string' || !options.username.trim()) {
    return 'username';
  }
  if (options.timeout && !(Number(options.timeout) > 0)) {
    return 'timeout';
  }
  const authType = getSSHAuthType(options);
  if (authType === 'privatekey' && !options.privatekey) {
    return 'private_key';
  }
  if (authType === 'password' && !options.password) {
    return 'password';
  }
  return null;
}

export function getSSHClientOptions(options, readFile) {
  const config = {
    host: options.host,
    port: options.port,
    username: options.username,
    readyTimeout: options.timeout > 0 ? options.timeout * 1000 : 30000,
    keepaliveInterval: 10000,
  };

  const authType = getSSHAuthType(options);
  if (authType === 'privatekey') {
    config.privateKey = readFile(options.privatekey, options.privatekeybookmark);
    config.passphrase = options.passphrase || undefined;
  } else if (authType === 'agent') {
    config.agent = options.agentPath || process.env.SSH_AUTH_SOCK
      || (process.platform === 'win32' && 'pageant');
    if (!config.agent) {
      throw new Error('Please configure agent path or set env SSH_AUTH_SOCK');
    }
  } else {
    config.password = options.password;
  }
  return config;
}

export function connectSSH(config, signal) {
  if (signal && signal.aborted) {
    return Promise.reject(new Error('SSH connection cancelled'));
  }

  const client = new ssh2.Client();
  const cancel = () => client.destroy();
  const cleanup = () => {
    if (signal) {
      signal.removeEventListener('abort', cancel);
    }
  };
  return new Promise((resolve, reject) => {
    client.once('ready', () => resolve(client));
    client.on('error', (error) => {
      cancel();
      reject(error);
    });
    client.once('close', () => {
      cleanup();
      reject(new Error('SSH connection closed'));
    });
    if (signal) {
      signal.addEventListener('abort', cancel);
    }
    try {
      client.connect(config);
    } catch (error) {
      // Invalid keys can throw before ssh2 creates a socket or emits close.
      cleanup();
      cancel();
      reject(error);
    }
  });
}

// SSH authentication only. No forwarding request or Redis client.
export async function testSSH(config, signal) {
  const client = await connectSSH(config, signal);
  client.destroy();
}

// ioredis supplies each node's actual address, including nodes discovered by Cluster.
// Reuse one SSH session and open a channel per socket without local TCP listeners.
export function getSSHConnector(ssh) {
  const forward = promisify(ssh.forwardOut.bind(ssh));
  return class SSHConnector extends Redis.AbstractConnector {
    constructor(options) {
      super(options.disconnectTimeout);
      this.options = options;
    }

    async connect() {
      this.connecting = true;
      const { connectTimeout } = this.options;
      if (!connectTimeout) {
        return this.openChannel();
      }

      // ioredis starts its socket timer only after the connector returns a stream.
      let timer;
      const deadline = new Promise((resolve, reject) => {
        timer = setTimeout(() => {
          this.connecting = false;
          if (this.stream) {
            this.stream.destroy();
          }
          reject(new Error('Redis connection over SSH timed out'));
        }, connectTimeout);
      });
      try {
        return await Promise.race([this.openChannel(), deadline]);
      } finally {
        clearTimeout(timer);
      }
    }

    async openChannel() {
      const { host, port, tls } = this.options;
      const channel = await forward('127.0.0.1', 0, host, Number(port));
      if (!this.connecting) {
        channel.destroy();
        throw new Error('SSH connection closed');
      }
      this.stream = channel;
      if (tls) {
        const servername = tls.servername
          || (tls.rejectUnauthorized && !isIP(host) ? host : undefined);
        this.stream = connectTLS({
          ...tls, socket: channel, host, servername,
        });
        await once(this.stream, 'secureConnect');
      }
      return this.stream;
    }
  };
}
