const path = require('path');
const fs = require('fs');

// 极简 .env 加载（不引入 dotenv 依赖）
const envFile = path.join(__dirname, '..', '.env');
if (fs.existsSync(envFile)) {
  for (const line of fs.readFileSync(envFile, 'utf8').split('\n')) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && !(m[1] in process.env)) {
      process.env[m[1]] = m[2];
    }
  }
}

const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  databasePath: path.resolve(__dirname, '..', process.env.DATABASE_PATH || './data/family-tree.db'),
  wxAppId: process.env.WX_APPID || '',
  wxAppSecret: process.env.WX_APPSECRET || '',
  // 独立于登录密钥的邀请签名密钥；生产必须由部署环境提供，不能复用 AppSecret。
  invitationSecret: process.env.INVITATION_SECRET || '',
  invitationTtlSeconds: parseInt(process.env.INVITATION_TTL_SECONDS || '604800', 10),
  // ⚠️ 安全风险：开发模式允许伪造登录，生产严禁开启
  devAuth: process.env.DEV_AUTH === '1' && !process.env.WX_APPSECRET,
  sessionTtlDays: parseInt(process.env.SESSION_TTL_DAYS || '30', 10),
};

module.exports = config;
