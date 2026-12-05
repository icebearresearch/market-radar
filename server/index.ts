import express from 'express';
import { resolve } from 'node:path';
try { process.loadEnvFile(); } catch {}
const { app }=await import('./app.js');
const { store,reporter,gno,feed,telegram }=await import('./runtime.js');
const port=Number(process.env.PORT??4173),host=process.env.HOST??'127.0.0.1';
if (process.argv.includes('--production')) {
  app.use(express.static(resolve('dist')));
  app.get('/{*path}', (_req, res) => res.sendFile(resolve('dist/index.html')));
} else {
  const { createServer } = await import('vite');
  const vite = await createServer({ server: { middlewareMode: true }, appType: 'spa' });
  app.use(vite.middlewares);
}
const server = app.listen(port, host, () => process.stdout.write(`${JSON.stringify({ event: 'listening', url: `http://${host}:${port}` })}\n`));
void feed.start();
gno.start();
void reporter.start();
const telegramTimer=setInterval(()=>void telegram.tick(),10000);
let stopping=false;
async function stop() {
  if(stopping)return;stopping=true;
  feed.stop();gno.stop();
  await reporter.stop();clearInterval(telegramTimer);await telegram.stop();
  server.close(() => { store.close(); process.exit(0); });
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
