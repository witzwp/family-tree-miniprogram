/**
 * 成员路由。
 */
const express = require('express');
const db = require('../db/connection');
const { requireAuth, isFamilyMember } = require('../middleware/auth');
const memberService = require('../services/memberService');

const router = express.Router();
router.use(requireAuth);

// Object routes never trust query/body familyId: resolve family from the member row.
router.use('/:id', (req, res, next) => {
  const row = db.prepare('SELECT family_id FROM members WHERE id = ?').get(req.params.id);
  if (row && !isFamilyMember(req.user.id, row.family_id)) {
    return res.status(403).json({ code: 403, message: '无权访问该成员', data: null });
  }
  next();
});

// Collection routes validate their explicit family filter before accessing data.
router.use((req, res, next) => {
  const familyId = req.query.familyId || (req.body && req.body.familyId);
  if (!familyId) return next();
  if (!isFamilyMember(req.user.id, Number(familyId))) {
    return res.status(403).json({ code: 403, message: '无权访问该家族', data: null });
  }
  next();
});
router.get('/search', (req, res) => {
  const { familyId, keyword, generation, gender, limit, fuzzy } = req.query;
  const result = memberService.searchMembers(req.user.id, {
    familyId, keyword, generation, gender, limit,
    fuzzy: fuzzy === 'true' || fuzzy === '1',
  });
  res.json({ ...result, data: result.data || [] });
});

/** GET /api/members/tree */
router.get('/tree', (req, res) => {
  const { familyId, rootId, depth } = req.query;
  const result = memberService.getFamilyTree(familyId, req.user.id, rootId, Number(depth) || 5);
  res.status(statusFor(result)).json(result);
});

/** GET /api/members/stats */
router.get('/stats', (req, res) => {
  const result = memberService.getFamilyStats(req.user.id, req.query.familyId);
  res.status(statusFor(result)).json(result);
});

/** POST /api/members */
router.post('/', (req, res) => {
  const result = memberService.createMember(req.user.id, req.body || {});
  res.status(result.code === 0 ? 201 : 400).json(result);
});

/** GET /api/members/:id */
router.get('/:id', (req, res) => {
  const result = memberService.getMember(req.params.id, req.user.id);
  res.status(result.code === 0 ? 200 : result.code === 403 ? 403 : 404).json(result);
});

function statusFor(result) {
  if (result.code === 0) return 200;
  if (result.code === 403) return 403;
  if (result.message === '成员不存在') return 404;
  return 400;
}

/** PUT /api/members/:id */
router.put('/:id', (req, res) => {
  const result = memberService.updateMember(req.user.id, req.params.id, req.body || {});
  res.status(statusFor(result)).json(result);
});

/** DELETE /api/members/:id */
router.delete('/:id', (req, res) => {
  const result = memberService.deleteMember(req.user.id, req.params.id);
  res.status(statusFor(result)).json(result);
});

module.exports = router;
