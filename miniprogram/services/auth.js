/**
 * 认证服务。
 */
const { request } = require('../utils/request');

/**
 * 微信登录：code → 后端签发 token。
 * @param {Object} data - { code, avatarUrl?, nickName? }
 */
function login(data) {
  return request({ method: 'POST', path: '/api/auth/login', data });
}

/** 登录状态（需要已保存的 token） */
function checkStatus() {
  return request({ method: 'GET', path: '/api/auth/status' });
}

/**
 * 更新用户资料。
 * @param {Object} data - { avatarUrl?, nickName? }
 */
function updateProfile(data) {
  return request({ method: 'PUT', path: '/api/auth/profile', data });
}

module.exports = { login, checkStatus, updateProfile };
