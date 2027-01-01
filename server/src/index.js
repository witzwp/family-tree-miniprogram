const config = require('./config');
const db = require('./db/connection');
const exportService = require('./services/exportService');
const app = require('./app');

exportService.startCleanup(db);

app.listen(config.port, () => {
  console.log(`family-tree-server listening on http://127.0.0.1:${config.port}`);
  if (config.devAuth) {
    console.warn('⚠️  DEV_AUTH 已开启：允许 dev-<name> 伪造登录，仅限本地开发！');
  }
});
