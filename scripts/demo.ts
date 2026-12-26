/** Writes the invented demo repository into out/demo. */
import { fileURLToPath } from 'node:url';
import { createShelf } from '../fixtures/shelf.ts';

const folder = fileURLToPath(new URL('../out/demo', import.meta.url));
createShelf(folder);
console.log(`Демо-репозиторій: ${folder}`);
