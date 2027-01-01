const crypto = require('crypto');

/**
 * 微信 code2session 服务。
 * 生产：调用微信 jscode2session 接口换取 openid。
 * 开发（未配置 AppSecret 且 DEV_AUTH=1）：接受 "dev-<name>" 形式的 code，
 * 直接以该名字伪造 openid，方便本地调试。
 */

const config = require('../config');

/**
 * Exchanges a wx.login code for an openid.
 * @param {string} code - wx.login() code, or dev-<name> in dev mode.
 * @return {Promise<{openid: string, unionid?: string}>}
 */
async function code2session(code) {
  if (config.devAuth) {
    // 开发模式："dev-<name>" 登录为指定身份；真实 wx.login code 统一映射到
    // 固定的 dev-wxuser 身份，保证本地开发登录状态稳定。
    if (typeof code === 'string' && code.startsWith('dev-')) {
      return { openid: `dev-${code.slice(4)}` };
    }
    return { openid: 'dev-wxuser' };
  }

  if (!config.wxAppSecret) {
    throw Object.assign(new Error('服务端未配置微信 AppSecret，且未开启开发模式'), { status: 500 });
  }

  const url = 'https://api.weixin.qq.com/sns/jscode2session'
    + `?appid=${encodeURIComponent(config.wxAppId)}`
    + `&secret=${encodeURIComponent(config.wxAppSecret)}`
    + `&js_code=${encodeURIComponent(code)}`
    + '&grant_type=authorization_code';

  const res = await fetch(url);
  const body = await res.json();
  if (body.errcode) {
    throw Object.assign(new Error(`微信登录失败: ${body.errmsg} (${body.errcode})`), { status: 502 });
  }
  return { openid: body.openid, unionid: body.unionid };
}

/**
 * Creates a new session token for a user.
 * @param {import('better-sqlite3').Database} db - Database instance.
 * @param {number} userId - User id.
 * @param {number} ttlDays - Token lifetime in days.
 * @return {string} The session token.
 */
function createSession(db, userId, ttlDays) {
  const token = crypto.randomBytes(32).toString('hex');
  db.prepare(
    `INSERT INTO sessions (token, user_id, expires_at)
     VALUES (?, ?, datetime('now', '+' || ? || ' days'))`
  ).run(token, userId, String(ttlDays));
  return token;
}

/**
 * Finds a valid session and its user.
 * @param {import('better-sqlite3').Database} db - Database instance.
 * @param {string} token - Session token.
 * @return {Object|null} {session, user} or null.
 */
function findSession(db, token) {
  return db.prepare(
    `SELECT s.id AS session_id, s.expires_at, u.*
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.token = ? AND s.expires_at > datetime('now')`
  ).get(token) || null;
}

module.exports = { code2session, createSession, findSession };
