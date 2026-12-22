import { readFile } from 'node:fs/promises';

// Webpack resolves extensionless ES modules in src. Keep the Node build scripts in CommonJS.
const src = new URL('../src/', import.meta.url).href;

export function resolve(name, context, nextResolve) {
  // Test component logic without mounting child views or starting Electron.
  const fromView = context.parentURL && context.parentURL.endsWith('.vue');
  if (name === '@/redisClient.js' || (fromView && name === '../redisClient')) {
    return { url: 'data:text/javascript,export default {}', shortCircuit: true };
  }
  if (fromView && (name.startsWith('@/components/') || name.endsWith('.vue')
    || name === 'electron' || name === '@/commands')) {
    const stub = 'export default {}; export const ipcRenderer = {}, allCMD = {};';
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
