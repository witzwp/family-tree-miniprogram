'use strict';

/** Request exactly one one-send grant for one user/member/reminder node. */
function requestOneTimeConsent(templateId) {
  return new Promise((resolve) => {
    if (!templateId || typeof wx.requestSubscribeMessage !== 'function') {
      resolve({ status: 'templateMissing', templateId: templateId || '', errorCode: 'unsupported' });
      return;
    }
    wx.requestSubscribeMessage({
      tmplIds: [templateId],
      success: (result) => {
        const value = result && result[templateId];
        const status = value === 'accept' ? 'accept' : value === 'reject' ? 'reject'
          : value === 'ban' ? 'ban' : 'unknown';
        resolve({ status, templateId, rawStatus: value || 'missing' });
      },
      fail: (error) => {
        const message = error && error.errMsg ? error.errMsg : '';
        const status = /cancel|reject/i.test(message) ? 'reject' : 'unknown';
        resolve({ status, templateId, errorCode: 'request_failed' });
      },
    });
  });
}

function mapConsentResult(result) {
  if (!result) return 'unknown';
  return {
    accept: 'subscribed-awaiting-schedule',
    reject: 'denied',
    ban: 'pushUnavailable',
    unknown: 'unknown',
  }[result.status] || 'unknown';
}

module.exports = { requestOneTimeConsent, mapConsentResult };
