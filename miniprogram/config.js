/**
 * 全局配置。
 * DEV: 本地开发连本机后端；真机预览时改成局域网 IP（如 http://192.168.1.x:3000）。
 * 独立验证后端可经 wx.setStorageSync('apiBaseUrl', ...) 指定公开服务地址；
 * 此值仅是 URL，绝不存放 token 或密钥。
 */
const config = {
  // 默认值；request() 每次读取测试 URL 覆盖，避免小程序重载后的旧模块缓存。
  apiBaseUrl: 'http://127.0.0.1:3000',
  tokenKey: 'authToken',
};

module.exports = config;
