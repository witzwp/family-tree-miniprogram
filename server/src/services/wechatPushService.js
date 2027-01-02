'use strict';

const config = require('../config');
const DEFAULT_TIMEOUT_MS = 10000;
const RETRYABLE_CODES = new Set([-1, 45009, 45011]);
const CONSENT_CODES = new Set([43101]);
const PERMANENT_CODES = new Set([40003, 40013, 40037, 40125, 41030, 47003]);

class WechatPushService {
  constructor(options = {}) {
    this.config = options.config || config;
    this.fetch = options.fetch || globalThis.fetch;
    this.timeoutMs = options.timeoutMs || DEFAULT_TIMEOUT_MS;
    this.now = options.now || (() => new Date());
    this.token = null;
    this.tokenExpiresAt = 0;
  }

  configurationError() {
    if (!this.config.birthdayRemindersEnabled) return 'push_disabled';
    if (!this.config.wxAppId) return 'missing_appid';
    if (!this.config.wxAppSecret) return 'missing_appsecret';
    if (!this.config.wxBirthdayTemplateId) return 'missing_template';
    return null;
  }

  async getAccessToken() {
    if (this.token && this.now().getTime() < this.tokenExpiresAt) return this.token;
    const url = new URL('https://api.weixin.qq.com/cgi-bin/token');
    url.searchParams.set('grant_type', 'client_credential');
    url.searchParams.set('appid', this.config.wxAppId);
    url.searchParams.set('secret', this.config.wxAppSecret);
    const result = await this.request(url);
    if (result.kind !== 'response' || result.status !== 200) {
      return { error: { status: 'failed_retryable', code: result.kind === 'response' ? 'token_http_error' : `token_${result.kind}`, httpStatus: result.status || null } };
    }
    if (!result.body || !result.body.access_token || !Number.isFinite(result.body.expires_in)) {
      return { error: { status: 'failed_retryable', code: 'token_error', wxErrcode: numeric(result.body && result.body.errcode), httpStatus: 200 } };
    }
    this.token = result.body.access_token;
    this.tokenExpiresAt = this.now().getTime() + Math.max(60, result.body.expires_in - 300) * 1000;
    return this.token;
  }

  async request(url, options = {}) {
    if (typeof this.fetch !== 'function') {
      return { kind: 'transport_unavailable', error: new Error('No HTTP transport configured') };
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      const response = await this.fetch(url, { ...options, signal: controller.signal });
      let body = null;
      try {
        body = await response.json();
      } catch (_) {
        body = null;
      }
      return { kind: 'response', status: response.status, body };
    } catch (error) {
      const timedOut = error && (error.name === 'AbortError' || error.name === 'TimeoutError');
      return { kind: timedOut ? 'timeout' : 'network', error };
    } finally {
      clearTimeout(timer);
    }
  }

  /** Build only template-required name, celebration date and reminder-node data. */
  messagePayload(reminder, member) {
    const data = {
      name1: { value: String(member.name).slice(0, 20) },
      date2: { value: reminder.occurrence_date },
      thing3: { value: reminder.offset_days === 0 ? '生日当天' : `生日前${reminder.offset_days}天` },
    };
    return {
      touser: reminder.openid,
      template_id: this.config.wxBirthdayTemplateId,
      page: `pages/member/detail?id=${reminder.member_id}&familyId=${reminder.family_id}`,
      miniprogram_state: 'formal',
      lang: 'zh_CN',
      data,
    };
  }

  async sendBirthdayReminder(reminder, member) {
    const missing = this.configurationError();
    if (missing) return { status: 'failed_permanent', code: missing, httpStatus: null };
    const token = await this.getAccessToken();
    if (typeof token !== 'string') return token.error;
    const url = new URL('https://api.weixin.qq.com/cgi-bin/message/subscribe/send');
    url.searchParams.set('access_token', token);
    const result = await this.request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(this.messagePayload(reminder, member)),
    });
    if (result.kind === 'timeout' || result.kind === 'network' || result.kind === 'transport_unavailable') {
      // The request may have reached WeChat. Never turn this into an automatic retry.
      return { status: 'unknown', code: `send_${result.kind}`, httpStatus: null };
    }
    if (result.status !== 200) {
      const status = [408, 425, 429].includes(result.status) || result.status >= 500 ? 'failed_retryable' : 'failed_permanent';
      return { status, code: 'http_error', httpStatus: result.status, wxErrcode: numeric(result.body && result.body.errcode) };
    }
    const errcode = numeric(result.body && result.body.errcode);
    if (errcode === 0 && result.body.msgid !== undefined && result.body.msgid !== null) {
      return { status: 'succeeded', code: null, wxErrcode: 0, wxMsgid: String(result.body.msgid), httpStatus: 200 };
    }
    if (CONSENT_CODES.has(errcode)) {
      return { status: 'failed_permanent', code: 'consent_invalid', wxErrcode: errcode, httpStatus: 200, invalidateGrant: true };
    }
    const status = RETRYABLE_CODES.has(errcode) ? 'failed_retryable' : 'failed_permanent';
    return { status, code: 'wechat_errcode', wxErrcode: errcode, httpStatus: 200 };
  }
}

function numeric(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

module.exports = { WechatPushService, PERMANENT_CODES };
