const express = require('express');
const { notFound, errorHandler } = require('./middleware/error');

const app = express();

app.use(express.json({ limit: '1mb' }));

// 简单请求日志（开发）
app.use((req, res, next) => {
  // Never log query strings: archive download URLs carry one-time opaque tokens.
  console.log(`${req.method} ${req.path}`);
  next();
});

// 心跳
app.get('/api/health', (req, res) => {
  res.json({ code: 0, message: 'ok', data: { uptime: process.uptime() } });
});

app.use('/api/auth', require('./routes/auth'));
app.use('/api/members', require('./routes/members'));
app.use('/api/families', require('./routes/families'));
app.use('/api/exports', require('./routes/exports'));
app.use('/api/birthdays', require('./routes/birthdays'));
app.use('/api/reminders', require('./routes/reminders'));

app.use(notFound);
app.use(errorHandler);

module.exports = app;
