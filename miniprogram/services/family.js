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

/** 加入家族；邀请由服务端验签并绑定到指定家族 */
function joinFamily(id, invitation) {
  return request({ method: 'POST', path: `/api/families/${id}/join`, data: { invitation } });
}

/** 生成海报：若服务端无可用真实小程序码，Promise 拒绝且不返回海报 */
function createInvitationPoster(id) {
  return request({ method: 'POST', path: `/api/families/${id}/poster` });
}

/** 扫码后查看脱敏邀请，仅登录用户可请求 */
function getInvitation(scene) {
  return request({ method: 'GET', path: `/api/families/invitations/${encodeURIComponent(scene)}` });
}

/** 必须由用户明确确认加入；服务端从已验签邀请解析 familyId */
function acceptInvitation(scene) {
  return request({ method: 'POST', path: `/api/families/invitations/${encodeURIComponent(scene)}/join` });
}

/** 退出家族 */
function leaveFamily(id) {
  return request({ method: 'POST', path: `/api/families/${id}/leave` });
}

module.exports = {
  getFamilies, createFamily, getFamilyDetail, joinFamily, leaveFamily,
  createInvitationPoster, getInvitation, acceptInvitation,
};
