import { existsSync, chmodSync } from 'node:fs';
if(existsSync('bin/reporter')&&process.platform!=='win32')chmodSync('bin/reporter',0o755);
