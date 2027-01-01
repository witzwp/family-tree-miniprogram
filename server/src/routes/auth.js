/**
 * 认证路由：登录 / 状态 / 资料更新。
 */
const express = require('express');
const db = require('../db/connection');
const config = require('../config');
const { requireAuth } = require('../middleware/auth');
const { code2session, createSession } = require('../services/wechat');
const { serialize } = require('../services/memberService');

const router = express.Router();

/**
 * POST /api/auth/login
 * body: { code, avatarUrl?, nickName? }
 */
router.post('/login', async (req, res, next) => {
  try {
    const { code, avatarUrl, nickName } = req.body || {};
    if (!code) {
      return res.status(400).json({ code: -1, message: '缺少登录 code' });
    }

    const { openid, unionid } = await code2session(code);

    let user = db.prepare('SELECT * FROM users WHERE openid = ?').get(openid);
    if (user) {
      db.prepare(
        `UPDATE users SET avatar_url = COALESCE(?, avatar_url),
                          nickname = COALESCE(?, nickname),
                          unionid = COALESCE(?, unionid),
                          last_login_at = datetime('now')
         WHERE id = ?`
      ).run(avatarUrl || null, nickName || null, unionid || null, user.id);
    } else {
      const info = db.prepare(
        `INSERT INTO users (openid, unionid, avatar_url, nickname, last_login_at)
         VALUES (?, ?, ?, ?, datetime('now'))`
      ).run(openid, unionid || null, avatarUrl || null, nickName || null);
      user = db.prepare('SELECT * FROM users WHERE id = ?').get(info.lastInsertRowid);
    }

    const token = createSession(db, user.id, config.sessionTtlDays);
    res.json({
      code: 0,
      message: '登录成功',
      data: {
        token,
        user: { id: user.id, avatarUrl: user.avatar_url, nickname: user.nickname },
      },
    });
  } catch (err) {
    next(err);
  }
});

/**
 * GET /api/auth/status
 */
router.get('/status', requireAuth, (req, res) => {
  const user = req.user;
  const membership = db.prepare(
    `SELECT fm.family_id, m.id AS member_id
     FROM family_members fm
     LEFT JOIN members m ON m.user_id = ? AND m.family_id = fm.family_id
     WHERE fm.user_id = ?
     ORDER BY fm.joined_at LIMIT 1`
  ).get(user.id, user.id);

  let memberInfo = null;
  if (membership && membership.member_id) {
    const row = db.prepare('SELECT * FROM members WHERE id = ?').get(membership.member_id);
    memberInfo = serialize(row);
  }

  res.json({
    code: 0,
    message: 'ok',
    data: {
      isLoggedIn: true,
      isRegistered: Boolean(membership && membership.member_id),
      userInfo: { id: user.id, avatarUrl: user.avatar_url, nickname: user.nickname },
      memberInfo,
    },
  });
});

/**
 * PUT /api/auth/profile
 * body: { avatarUrl?, nickName? }
 */
router.put('/profile', requireAuth, (req, res) => {
  const { avatarUrl, nickName } = req.body || {};
  db.prepare(
    `UPDATE users SET avatar_url = COALESCE(?, avatar_url),
                      nickname = COALESCE(?, nickname),
                      updated_at = datetime('now')
     WHERE id = ?`
  ).run(avatarUrl || null, nickName || null, req.user.id);
  res.json({ code: 0, message: '更新成功' });
});

module.exports = router;
