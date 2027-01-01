/**
 * 全局配置。
 * DEV: 本地开发连本机后端；真机预览时改成局域网 IP（如 http://192.168.1.x:3000）。
 */
const config = {
  apiBaseUrl: 'http://127.0.0.1:3000',
  tokenKey: 'authToken',
};

module.exports = config;
