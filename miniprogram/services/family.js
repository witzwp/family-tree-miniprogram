/**
 * 家族服务：对应 server 的 /api/families。
 */
const { request } = require('../utils/request');

/** 我加入的家族列表 */
function getFamilies() {
  return request({ method: 'GET', path: '/api/families' });
}

/** 创建家族 @param {Object} data - { name, description? } */
function createFamily(data) {
  return request({ method: 'POST', path: '/api/families', data });
}

/** 家族详情 */
function getFamilyDetail(id) {
  return request({ method: 'GET', path: `/api/families/${id}` });
}

/** 加入家族 */
function joinFamily(id) {
  return request({ method: 'POST', path: `/api/families/${id}/join` });
}

/** 退出家族 */
function leaveFamily(id) {
  return request({ method: 'POST', path: `/api/families/${id}/leave` });
}

module.exports = { getFamilies, createFamily, getFamilyDetail, joinFamily, leaveFamily };
