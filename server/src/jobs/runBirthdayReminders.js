'use strict';

const db = require('../db/connection');
const { runOnce } = require('./birthdayReminderJob');
const { WechatPushService } = require('../services/wechatPushService');

async function main() {
  try {
    const summary = await runOnce(new Date(), new WechatPushService());
    // Counts and stable error categories only: never print tokens, secrets, openids or message payloads.
    console.log(JSON.stringify(summary));
    process.exitCode = 0;
  } catch (error) {
    console.error(`Birthday reminder run failed: ${error.name || 'Error'}`);
    process.exitCode = 1;
  } finally {
    db.close();
  }
}

main();
