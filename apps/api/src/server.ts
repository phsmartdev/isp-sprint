import { startGlpiEntityWorker } from './services/glpiEntity';
import { loadConfig } from './config';
import { createDb } from './db/client';
import { buildApp } from './app';
import { importWorkerEnabled, startImportWorker } from './services/importWorker';
import { startSeoWorker } from './services/seoWorker';
import { startReputationWorker } from './services/reputationWorker';
import { startNewsWorker } from './services/newsletterWorker';
import { internetUrl } from './http/externalPortal';
import { startSocialWorker } from './services/marketingSocialCron';
import { startPublicationWorker } from './services/marketingPublicationWorker';

const config = loadConfig();
const { db, pool } = createDb(config.databaseUrl);
const app = await buildApp({ config, db });

// carga do RD Station (e demais importações) andando sozinha no servidor, com a tela fechada
const stopImport = importWorkerEnabled() ? startImportWorker(db, app.log) : () => {};

const stopSeo = startSeoWorker(db, app.log);
const stopReputation = startReputationWorker(db, app.log, config.publicUrl);
const stopNews = startNewsWorker(db, app.log, internetUrl(config));
const stopSocial = startSocialWorker(db, app.log);
const stopPublication=startPublicationWorker(db,app.log);
const stopGlpiEntities = startGlpiEntityWorker(db, app.log);

const shutdown = async (signal: string) => {
  app.log.info({ signal }, 'encerrando');
  stopImport();
  stopPublication();
  stopGlpiEntities();
  stopSeo();
  stopReputation();
  stopNews();
  stopSocial();
  await app.close();
  await pool.end();
  process.exit(0);
};
process.on('SIGINT', () => void shutdown('SIGINT'));
process.on('SIGTERM', () => void shutdown('SIGTERM'));

await app.listen({ port: config.port, host: process.env.API_HOST ?? '127.0.0.1' });
