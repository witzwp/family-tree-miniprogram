/**
 * 认证中间件：Bearer token → req.user / req.sessionId。
 */
const db = require('../db/connection');
const { findSession } = require('../services/wechat');

/**
 * Express middleware requiring a valid session token.
 * Attaches req.user (id, openid, avatar_url, nickname) and req.sessionId.
 */
function requireAuth(req, res, next) {
  const header = req.headers.authorization || '';
  const token = header.startsWith('Bearer ') ? header.slice(7) : null;
  if (!token) {
    return res.status(401).json({ code: 401, message: '未登录', data: null });
  }
  const row = findSession(db, token);
  if (!row) {
    return res.status(401).json({ code: 401, message: '登录已过期', data: null });
  }
  req.user = row;
  req.sessionId = row.session_id;
  next();
}

/**
 * Returns true if the user belongs to the given family.
 * @param {number} userId - User id.
 * @param {number} familyId - Family id.
 * @return {boolean}
 */
function isFamilyMember(userId, familyId) {
  const fam = db.prepare('SELECT id FROM families WHERE id = ?').get(familyId);
  if (!fam) return false;
  const row = db.prepare(
    'SELECT 1 AS ok FROM family_members WHERE user_id = ? AND family_id = ?'
  ).get(userId, familyId);
  return Boolean(row);
}

module.exports = { requireAuth, isFamilyMember };
