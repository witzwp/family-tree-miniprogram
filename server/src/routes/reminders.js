'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const service = require('../services/reminderService');

const router = express.Router();
router.use(requireAuth);

function familyIdFrom(req) {
  return req.query.familyId || (req.body && req.body.familyId);
}

router.get('/settings', (req, res) => {
  const settings = service.getSettings(req.user.id, familyIdFrom(req));
  if (!settings) return res.status(403).json({ code: 403, message: '无权访问该家族', data: null });
  res.json({ code: 0, message: 'ok', data: settings });
});

router.put('/settings', (req, res) => {
  const result = service.saveSettings(req.user.id, familyIdFrom(req), req.body);
  if (!result) return res.status(403).json({ code: 403, message: '无权访问该家族', data: null });
  if (result.invalid) return res.status(400).json({ code: 400, message: '提醒节点须为 0 至 30 的不重复整数', data: null });
  res.json({ code: 0, message: '设置已保存；请逐个节点完成一次性授权', data: result });
});

router.put('/members/:memberId', (req, res) => {
  const result = service.saveMemberSettings(req.user.id, req.params.memberId, req.body || {});
  if (!result || result.missing) return res.status(404).json({ code: 404, message: '成员不存在', data: null });
  if (result.forbidden) return res.status(403).json({ code: 403, message: '无权访问该成员', data: null });
  if (result.invalid) return res.status(400).json({ code: 400, message: '提醒设置无效', data: null });
  res.json({ code: 0, message: '设置已保存；请逐个节点完成一次性授权', data: result });
});

router.post('/consents', (req, res) => {
  const result = service.recordConsent(req.user.id, req.body || {});
  res.status(result.status).json({ code: result.code, message: result.message, data: result.data });
});

router.get('/capability', (req, res) => {
  res.json({ code: 0, message: 'ok', data: service.capability() });
});

module.exports = router;
