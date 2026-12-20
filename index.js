// -----------------------------------------------------------------------------
// Entry point: SDK wiring only. Every handler is registered BEFORE connect(),
// and delegates to the WaterApp (src/app.js).
//
// Environment variables provided by the Gladys supervisor, read by the SDK:
// GLADYS_HOST_API_URL, GLADYS_INTEGRATION_TOKEN, GLADYS_INTEGRATION_SELECTOR.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { WaterApp } from './src/app.js';
import { ACTIONS } from './src/constants.js';
import { FileStore } from './src/store.js';

const gladys = new GladysIntegration();
// The instant of the last download, the pause after a failure, the last
// readings and the values already given to Gladys are kept in /data, the one
// writable volume, so that a restart loop never downloads faster nor
// publishes a value twice as new.
const app = new WaterApp({
  gladys,
  store: new FileStore('/data/irish-water-levels-state.json', { logger }),
});
void app.init();

// --- Discovery: the stations already read (no extra download) ----------------
gladys.onScanRequest(() => app.scan());

// --- A device was created: its values now (dated), not at the next download --
gladys.onDeviceCreated((device) => app.deviceCreated(device));

// --- Configuration screen buttons ----------------------------------------------
gladys.onAction(ACTIONS.TEST, () => app.testConnection());
gladys.onAction(ACTIONS.SEARCH, (fields) => app.search(fields));

// --- Configuration changed by the user -----------------------------------------
gladys.onConfigUpdated(async (config) => {
  logger.info('Configuration updated: restarting');
  await app.start(config);
});

// --- Connection lifecycle -------------------------------------------------------
// A reconnection keeps the pauses and the last download; it publishes the
// status, the Discovery tab and the current values (dated) again. A
// configuration Gladys does not give is asked again by a timer (1 minute,
// then more and more spaced), with an error status.
gladys.on('connected', async () => {
  try {
    await app.connect(() => gladys.getConfig());
  } catch (err) {
    logger.error('Start failed', err);
  }
});
gladys.on('disconnected', () => app.stop());
gladys.handleShutdown(() => app.shutdown());

logger.info('Starting the Irish water levels integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
