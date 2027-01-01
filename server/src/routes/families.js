/**
 * 家族路由。
 */
const express = require('express');
const db = require('../db/connection');
const { requireAuth, isFamilyMember } = require('../middleware/auth');
const familyService = require('../services/familyService');

const router = express.Router();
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

/** POST /api/families/:id/join — 加入家族（通过成员关联） */
router.post('/:id/join', (req, res) => {
  const familyId = Number(req.params.id);
  const family = db.prepare('SELECT id FROM families WHERE id = ?').get(familyId);
  if (!family) {
    return res.status(404).json({ code: 404, message: '家族不存在', data: null });
  }
  db.prepare(
    `INSERT OR IGNORE INTO family_members (family_id, member_id, user_id, role)
     VALUES (?, NULL, ?, 'member')`
  ).run(familyId, req.user.id);
  res.json({ code: 0, message: '已加入' });
});

/** POST /api/families/:id/leave */
router.post('/:id/leave', (req, res) => {
  db.prepare('DELETE FROM family_members WHERE family_id = ? AND user_id = ?')
    .run(Number(req.params.id), req.user.id);
  res.json({ code: 0, message: '已退出' });
});

module.exports = router;
