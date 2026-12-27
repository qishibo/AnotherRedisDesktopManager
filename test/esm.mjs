import { readFile } from 'node:fs/promises';

// Webpack resolves extensionless ES modules in src. Keep the Node build scripts in CommonJS.
const src = new URL('../src/', import.meta.url).href;

export function resolve(name, context, nextResolve) {
  // Test component logic without mounting child views or starting Electron.
  const fromView = context.parentURL && context.parentURL.endsWith('.vue');
  if (name === '@/redisClient.js' || name === '@/storage.js') {
    return { url: new URL(name.slice(2), src).href, format: 'module', shortCircuit: true };
  }
  if ((fromView && (name.startsWith('@/components/') || name.endsWith('.vue')))
    || ['electron', '@/main.js', '@/commands', '@/commands.js', 'vxe-table'].includes(name)) {
    const stub = `export default { $bus: { $emit() {} } };
      export const ipcRenderer = {}, remote = {}, allCMD = {}, writeCMD = {}, VxeTable = {}, VxeColumn = {};`;
    return { url: `data:text/javascript,${stub}`, shortCircuit: true };
  }
  if (name.startsWith('.') && context.parentURL) {
    const url = new URL(name, context.parentURL).href;
    if (url.startsWith(src)) {
      return { url: /\.(js|vue)$/.test(url) ? url : `${url}.js`, format: 'module', shortCircuit: true };
    }
  }
  return nextResolve(name, context);
}

export async function load(url, context, nextLoad) {
  if (url.startsWith(src) && url.endsWith('.vue')) {
    const { default: compiler } = await import('vue-template-compiler');
    const { script } = compiler.parseComponent(await readFile(new URL(url), 'utf8'));
    return { format: 'module', source: script.content, shortCircuit: true };
  }
  return nextLoad(url, context);
}
