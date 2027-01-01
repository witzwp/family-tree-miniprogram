/**
 * 统一错误处理与 404。
 */
function notFound(req, res) {
  res.status(404).json({ code: 404, message: '接口不存在', data: null });
}

// eslint-disable-next-line no-unused-vars
function errorHandler(err, req, res, next) {
  const status = err.status || 500;
  if (status >= 500) {
    console.error(err);
  }
  res.status(status).json({ code: status, message: err.message || '服务器错误', data: null });
}

module.exports = { notFound, errorHandler };
