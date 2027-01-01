/**
 * 成员路由。
 */
const express = require('express');
const db = require('../db/connection');
const { requireAuth, isFamilyMember } = require('../middleware/auth');
const memberService = require('../services/memberService');

const router = express.Router();
router.use(requireAuth);

// 家族权限校验：所有成员类接口都要求目标家族成员身份
router.use((req, res, next) => {
  const familyId = req.query.familyId || (req.body && req.body.familyId);
  if (!familyId) return next(); // 无 familyId 时由 service 层回退解析
  if (!isFamilyMember(req.user.id, Number(familyId))) {
    return res.status(403).json({ code: 403, message: '无权访问该家族', data: null });
  }
  next();
});

/** GET /api/members/search */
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
  res.status(result.code === 0 ? 200 : 400).json(result);
});

/** GET /api/members/stats */
router.get('/stats', (req, res) => {
  const result = memberService.getFamilyStats(req.user.id, req.query.familyId);
  res.status(result.code === 0 ? 200 : 400).json(result);
});

/** POST /api/members */
router.post('/', (req, res) => {
  const result = memberService.createMember(req.user.id, req.body || {});
  res.status(result.code === 0 ? 201 : 400).json(result);
});

/** GET /api/members/:id */
router.get('/:id', (req, res) => {
  const result = memberService.getMember(req.params.id);
  res.status(result.code === 0 ? 200 : 404).json(result);
});

/** PUT /api/members/:id */
router.put('/:id', (req, res) => {
  const result = memberService.updateMember(req.user.id, req.params.id, req.body || {});
  res.status(result.code === 0 ? 200 : 400).json(result);
});

/** DELETE /api/members/:id */
router.delete('/:id', (req, res) => {
  const result = memberService.deleteMember(req.user.id, req.params.id);
  res.status(result.code === 0 ? 200 : 400).json(result);
});

module.exports = router;
