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
  wxBirthdayTemplateId: process.env.WX_BIRTHDAY_TEMPLATE_ID || '',
  birthdayRemindersEnabled: process.env.BIRTHDAY_REMINDERS_ENABLED === 'true',
  birthdayReminderSendTime: process.env.BIRTHDAY_REMINDER_SEND_TIME || '09:00',
  // ⚠️ 安全风险：开发模式允许伪造登录，生产严禁开启
  devAuth: process.env.DEV_AUTH === '1' && !process.env.WX_APPSECRET,
  sessionTtlDays: parseInt(process.env.SESSION_TTL_DAYS || '30', 10),
};

if (!/^([01]\d|2[0-3]):[0-5]\d$/.test(config.birthdayReminderSendTime)) {
  throw new Error('BIRTHDAY_REMINDER_SEND_TIME must be HH:mm (00:00-23:59)');
}

module.exports = config;
