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

/** Generate an archive for an authorized family (contacts require UI confirmation). */
function createExport(data) {
  return request({ method: 'POST', path: '/api/exports', data });
}

/** Poll only the creator's export job; no archive data is returned by polling. */
function getExport(taskId) {
  return request({ method: 'GET', path: `/api/exports/${encodeURIComponent(taskId)}` });
}

/** The task owner explicitly redeems a short-lived download URL after ready. */
function getExportDownloadUrl(taskId) {
  return request({ method: 'POST', path: `/api/exports/${encodeURIComponent(taskId)}/download-url` });
}

/** Revoke this job's temporary archive and download token. */
function revokeExport(taskId) {
  return request({ method: 'DELETE', path: `/api/exports/${encodeURIComponent(taskId)}` });
}

module.exports = {
  getFamilies, createFamily, getFamilyDetail, joinFamily, leaveFamily,
  createExport, getExport, getExportDownloadUrl, revokeExport,
};
