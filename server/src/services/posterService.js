'use strict';

const config = require('../config');

const ACCESS_TOKEN_URL = 'https://api.weixin.qq.com/cgi-bin/token';
const WXACODE_URL = 'https://api.weixin.qq.com/wxa/getwxacodeunlimit';
let cachedAccessToken = null;

/**
 * Returns a short-lived access token, retaining it only in backend memory.
 * The token is never returned to the mini-program or included in poster data.
 * @return {Promise<string>}
 */
async function getAccessToken(fetchImpl = fetch) {
  if (fetchImpl === fetch && cachedAccessToken && cachedAccessToken.expiresAt > Date.now() + 60_000) {
    return cachedAccessToken.value;
  }
  const query = new URLSearchParams({
    grant_type: 'client_credential',
    appid: config.wxAppId,
    secret: config.wxAppSecret,
  });
  const body = await fetchWechatJson(`${ACCESS_TOKEN_URL}?${query}`, fetchImpl);
  if (fetchImpl === fetch) {
    cachedAccessToken = {
      value: body.access_token,
      expiresAt: Date.now() + Math.min(Number(body.expires_in) || 7200, 7200) * 1000,
    };
  }
  return body.access_token;
}

/**
 * Calls the official unlimited mini-program-code API. It requires real AppID
 * and AppSecret; DEV_AUTH is deliberately not a QR-generation fallback.
 *
 * @param {string} scene - Signed, random invitation identifier (WXACODE scene limit: 32 chars).
 * @param {{fetchImpl?: typeof fetch, wechatClient?: {createMiniProgramCode: Function}}} [options]
 * @return {Promise<Buffer>} PNG/JPEG image bytes.
 */
async function createMiniProgramCode(scene, { fetchImpl = fetch, wechatClient } = {}) {
  if (wechatClient) return wechatClient.createMiniProgramCode(scene, { fetchImpl });
  if (!config.wxAppId || !config.wxAppSecret) {
    throw Object.assign(new Error('未配置小程序 AppID/AppSecret，不能生成可用小程序码'), {
      status: 503,
      code: 'QR_UNAVAILABLE',
    });
  }
  if (typeof scene !== 'string' || !scene || Buffer.byteLength(scene) > 32 || /[^\x20-\x7E]/.test(scene)) {
    throw Object.assign(new Error('邀请入口参数不符合小程序码要求'), { status: 500 });
  }
  const token = await getAccessToken(fetchImpl);
  const response = await fetchImpl(`${WXACODE_URL}?access_token=${encodeURIComponent(token)}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      scene,
      page: 'pages/family/poster',
      check_path: false,
      env_version: 'release',
      width: 430,
    }),
    signal: AbortSignal.timeout(10_000),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  const contentType = response.headers.get('content-type') || '';
  if (!response.ok || contentType.includes('json') || !isImage(bytes)) {
    let message = '微信未返回可用的小程序码';
    if (contentType.includes('json') || bytes[0] === 0x7B) {
      try {
        const error = JSON.parse(bytes.toString('utf8'));
        message = `小程序码生成失败：${error.errmsg || error.errcode || '微信接口错误'}`;
      } catch { /* Keep the generic error; do not echo response credentials. */ }
    }
    throw Object.assign(new Error(message), { status: 502, code: 'QR_UNAVAILABLE' });
  }
  return bytes;
}

/** @return {boolean} */
function isImage(bytes) {
  return bytes.length > 100 && (
    (bytes[0] === 0x89 && bytes.subarray(1, 4).toString() === 'PNG') ||
    (bytes[0] === 0xFF && bytes[1] === 0xD8 && bytes[2] === 0xFF)
  );
}

/** @return {Promise<Object>} */
async function fetchWechatJson(url, fetchImpl = fetch) {
  const response = await fetchImpl(url, {
    signal: AbortSignal.timeout(10_000),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok || body.errcode || !body.access_token) {
    throw Object.assign(new Error(`微信接口不可用：${body.errmsg || response.status}`), {
      status: 502,
      code: 'QR_UNAVAILABLE',
    });
  }
  return body;
}

module.exports = { createMiniProgramCode };
