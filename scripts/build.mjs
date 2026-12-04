import { cp, mkdir } from 'node:fs/promises';

const output = new URL('../dist/', import.meta.url);
await mkdir(output, { recursive: true });
await cp(new URL('../public/', import.meta.url), output, { recursive: true });
await cp(new URL('../edge-functions/', import.meta.url), new URL('edge-functions/', output), {
  recursive: true,
});
await cp(new URL('../package.json', import.meta.url), new URL('package.json', output));
console.log('EdgeOne upload directory: dist/');
