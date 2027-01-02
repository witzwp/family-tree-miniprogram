'use strict';

const { request } = require('../utils/request');
const { requestOneTimeConsent, mapConsentResult } = require('./subscribeMessage');

const NODE_LABELS = {
  off: '提醒已关闭',
  pendingConsent: '需为此年度节点单独授权',
  'subscribed-awaiting-schedule': '授权已记录，等待调度；不代表已送达',
  denied: '用户拒绝，可在本节点重新授权',
  templateMissing: '消息模板或小程序配置缺失',
  pushUnavailable: '推送服务不可用或订阅被禁用',
  exhausted: '本年度此节点授权额度已用完，请重新授权',
  sending: '发送中',
  sent: '已收到微信成功响应（不代表用户已阅读）',
  failed: '发送失败；请查看服务端审计状态',
  unknown: '结果未知，需人工核对，不会自动重发',
};

function nodeLabel(status) {
  return NODE_LABELS[status] || NODE_LABELS.unknown;
}

function list(familyId) {
  return request({ method: 'GET', path: '/api/birthdays', query: { familyId } });
}

function capability() {
  return request({ method: 'GET', path: '/api/reminders/capability' });
}

function getSettings(familyId) {
  return request({ method: 'GET', path: '/api/reminders/settings', query: { familyId } });
}

function saveSettings(familyId, enabled, offsets) {
  return request({ method: 'PUT', path: '/api/reminders/settings', data: { familyId, enabled, offsets } });
}

function saveMemberSettings(memberId, enabled, offsets) {
  return request({ method: 'PUT', path: `/api/reminders/members/${memberId}`, data: { enabled, offsets } });
}

function recordConsent(data) {
  return request({ method: 'POST', path: '/api/reminders/consents', data });
}

function newRequestId() {
  const random = `${Date.now().toString(36)}${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
  return `birthday_${random}`.slice(0, 128);
}

/** Explicit gesture only: no page-load authorization prompt. Default offsets are separate grants. */
async function authorizeNode({ templateId, memberId, offsetDays, clientRequestId, occurrenceDate }) {
  if (!templateId) return { consentStatus: 'templateMissing', grantRecorded: false };
  const requestId = clientRequestId || newRequestId();
  const result = await requestOneTimeConsent(templateId);
  const consentStatus = mapConsentResult(result);
  if (result.status !== 'accept') return { consentStatus, grantRecorded: false, clientRequestId: requestId };
  const response = await recordConsent({ memberId, offsetDays, clientRequestId: requestId, occurrenceDate });
  return {
    ...response,
    consentStatus: 'subscribed-awaiting-schedule',
    grantRecorded: true,
    deliverySucceeded: false,
    clientRequestId: requestId,
  };
}

module.exports = {
  NODE_LABELS,
  nodeLabel,
  list,
  capability,
  getSettings,
  saveSettings,
  saveMemberSettings,
  recordConsent,
  authorizeNode,
  newRequestId,
};
