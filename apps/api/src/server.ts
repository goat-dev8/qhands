import { startServer } from './runtime.js';
const { port } = await startServer();
console.log(`hands-api listening on :${port} (testnet only, worker verification = DEV allow-list)`);
