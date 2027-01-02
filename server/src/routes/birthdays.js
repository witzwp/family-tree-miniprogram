'use strict';

const express = require('express');
const { requireAuth } = require('../middleware/auth');
const birthdayService = require('../services/birthdayService');

const router = express.Router();
router.use(requireAuth);

router.get('/', (req, res) => {
  const result = birthdayService.listBirthdays(req.user.id, req.query.familyId);
  if (!result) return res.status(403).json({ code: 403, message: '无权访问该家族', data: null });
  res.json({ code: 0, message: 'ok', data: { windowDays: 30, timeZone: 'Asia/Shanghai', members: result } });
});

module.exports = router;
