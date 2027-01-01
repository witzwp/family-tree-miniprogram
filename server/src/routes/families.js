const express = require('express');
const db = require('../db/connection');
const config = require('../config');
const { requireAuth, isFamilyMember } = require('../middleware/auth');
const familyService = require('../services/familyService');
const invitationService = require('../services/familyInvitationService');
const posterService = require('../services/posterService');

const router = express.Router();
const asyncRoute = handler => (req, res, next) => Promise.resolve(handler(req, res, next)).catch(next);

/** A 503 for a blocked poster includes safe display metadata, never a fake code. */
function sendPosterUnavailable(res, error, family) {
  const status = error.status || (error.code ? 503 : 500);
  res.status(status).json({
    code: error.code || 'QR_UNAVAILABLE',
    message: error.message,
    data: {
      available: false,
      familyName: family.name,
      invitationText: '家是最温暖的归处，邀请您加入我们的家族',
      entryInstructions: '使用微信长按识别小程序码，查看邀请后确认加入',
      defaultAvatar: '/images/default-avatar.png',
    },
  });
}

/** POST /api/families/:id/poster — member-only redacted data and real WXACODE. */
router.post('/:id/poster', requireAuth, asyncRoute(async (req, res) => {
  const familyId = Number(req.params.id);
  if (!Number.isSafeInteger(familyId) || familyId <= 0) {
    return res.status(400).json({ code: 400, message: '家族参数无效', data: null });
  }
  const family = db.prepare('SELECT id, name FROM families WHERE id = ?').get(familyId);
  if (!family) return res.status(404).json({ code: 404, message: '家族不存在', data: null });
  if (!isFamilyMember(req.user.id, familyId)) {
    return res.status(403).json({ code: 403, message: '仅家族成员可生成邀请海报', data: null });
  }
  if (!config.invitationSecret || config.invitationSecret.length < 32) {
    return sendPosterUnavailable(res, Object.assign(new Error('未配置邀请签名密钥，不能生成邀请海报'), {
      code: 'INVITATION_UNAVAILABLE',
    }), family);
  }
  let invitation;
  try {
    invitation = invitationService.createInvitationRecord(familyId, req.user.id);
    const image = await posterService.createMiniProgramCode(invitation.publicId);
    // Roll back the unused invitation if a client disconnects during generation.
    res.on('close', () => {
      if (!res.writableEnded) {
        db.prepare('DELETE FROM family_invitations WHERE public_id = ?').run(invitation.publicId);
      }
    });
    res.on('finish', () => {
      db.prepare('DELETE FROM family_invitations WHERE public_id = ? AND expires_at <= ?')
        .run(invitation.publicId, Math.floor(Date.now() / 1000));
    });
    res.json({
      code: 0,
      message: 'ok',
      data: {
        available: true,
        familyName: family.name,
        invitationText: '家是最温暖的归处，邀请您加入我们的家族',
        entryInstructions: '使用微信长按识别小程序码，查看邀请后确认加入',
        defaultAvatar: '/images/default-avatar.png',
        qrCodeDataUrl: `data:image/png;base64,${image.toString('base64')}`,
        expiresAt: invitation.expiresAt,
      },
    });
  } catch (error) {
    if (invitation) {
      db.prepare('DELETE FROM family_invitations WHERE public_id = ?').run(invitation.publicId);
    }
    if (error.status >= 400 && error.status < 500 || error.code === 'QR_UNAVAILABLE') {
      return sendPosterUnavailable(res, error, family);
    }
    throw error;
  }
}));

/** GET /api/families/invitations/:scene — login required, safe family preview only. */
router.get('/invitations/:scene', requireAuth, (req, res, next) => {
  try {
    const invitation = invitationService.resolveInvitation(req.params.scene);
    res.json({
      code: 0,
      message: 'ok',
      data: {
        familyName: invitation.familyName,
        expiresAt: invitation.expiresAt,
        alreadyMember: isFamilyMember(req.user.id, invitation.familyId),
      },
    });
  } catch (error) { next(error); }
});

/** POST /api/families/invitations/:scene/join — explicit action; scene is sole source of family. */
router.post('/invitations/:scene/join', requireAuth, (req, res, next) => {
  try {
    const result = invitationService.joinFamily(req.user.id, req.params.scene);
    res.json({ code: 0, message: result.message, data: result });
  } catch (error) { next(error); }
});

router.use(requireAuth);

/** GET /api/families — 我加入的家族 */
router.get('/', (req, res) => {
  res.json({ code: 0, message: 'ok', data: familyService.getFamilies(req.user.id) });
});

/** POST /api/families — 创建家族 */
router.post('/', (req, res) => {
  const { name, description } = req.body || {};
  const result = familyService.createFamily(req.user.id, name, description);
  res.status(result.code === 0 ? 201 : 400).json(result);
});

/** GET /api/families/:id */
router.get('/:id', (req, res) => {
  if (!isFamilyMember(req.user.id, Number(req.params.id))) {
    return res.status(403).json({ code: 403, message: '无权访问该家族', data: null });
  }
  const result = familyService.getFamilyDetail(req.user.id, req.params.id);
  res.status(result.code === 0 ? 200 : 404).json(result);
});

/** POST /api/families/:id/join — requires a signed invitation, not familyId alone. */
router.post('/:id/join', (req, res, next) => {
  const familyId = Number(req.params.id);
  if (!Number.isSafeInteger(familyId) || familyId <= 0) {
    return res.status(400).json({ code: 400, message: '家族参数无效', data: null });
  }
  if (!db.prepare('SELECT id FROM families WHERE id = ?').get(familyId)) {
    return res.status(404).json({ code: 404, message: '家族不存在', data: null });
  }
  const publicId = (req.body && (req.body.invitation || req.body.scene)) || '';
  try {
    invitationService.resolveInvitation(publicId, familyId);
    const result = invitationService.joinFamily(req.user.id, publicId);
    res.json({ code: 0, message: result.message, data: result });
  } catch (error) { next(error); }
});

/** POST /api/families/:id/leave */
router.post('/:id/leave', (req, res) => {
  const result = db.prepare('DELETE FROM family_members WHERE family_id = ? AND user_id = ?')
    .run(Number(req.params.id), req.user.id);
  if (result.changes === 0) {
    return res.status(403).json({ code: 403, message: '您不是该家族成员，无法退出', data: null });
  }
  res.json({ code: 0, message: '已退出' });
});

module.exports = router;
