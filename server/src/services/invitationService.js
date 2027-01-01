'use strict';

const crypto = require('crypto');
const config = require('../config');

const INVITATION_TYPE = 'family-invite';
const MAX_TTL_SECONDS = 7 * 24 * 60 * 60;
const MAX_FUTURE_SKEW_SECONDS = 5 * 60;

/**
 * Creates a compact HMAC-SHA256 signed invitation.
 * The payload binds the family, creator, expiry, and a random nonce. No family
 * data or reusable session/access token is included in the signed value.
 *
 * @param {{familyId: number, userId: number, secret: string, now?: Date, ttlSeconds?: number}} options
 * @return {string}
 */
function createInvitation({ familyId, userId, secret, now = new Date(), ttlSeconds = config.invitationTtlSeconds }) {
  if (!secret || secret.length < 32) {
    throw Object.assign(new Error('邀请签名配置不可用'), { status: 503, code: 'INVITATION_UNAVAILABLE' });
  }
  if (!Number.isSafeInteger(familyId) || familyId <= 0 || !Number.isSafeInteger(userId) || userId <= 0) {
    throw Object.assign(new Error('邀请参数无效'), { status: 400 });
  }
  if (!Number.isSafeInteger(ttlSeconds) || ttlSeconds <= 0 || ttlSeconds > MAX_TTL_SECONDS) {
    throw Object.assign(new Error('邀请有效期配置无效'), { status: 500 });
  }
  const issuedAt = Math.floor(now.getTime() / 1000);
  const payload = {
    v: 1,
    typ: INVITATION_TYPE,
    fid: familyId,
    uid: userId,
    iat: issuedAt,
    exp: issuedAt + ttlSeconds,
    nonce: crypto.randomBytes(16).toString('base64url'),
  };
  const encoded = Buffer.from(JSON.stringify(payload)).toString('base64url');
  const signature = sign(encoded, secret);
  return `${encoded}.${signature}`;
}

/**
 * Verifies shape, signature, issue time, and expiry before returning an
 * allowlisted invitation payload. A token's familyId can never be changed on
 * its own: every payload byte is covered by the signature.
 *
 * @param {string} token
 * @param {string} secret
 * @param {Date} [now]
 * @return {Object}
 */
function verifyInvitation(token, secret, now = new Date()) {
  if (!secret || secret.length < 32) {
    throw invitationError('邀请签名配置不可用', 503, 'INVITATION_UNAVAILABLE');
  }
  if (typeof token !== 'string' || token.length > 2048) {
    throw invitationError('邀请参数无效', 400, 'INVITATION_INVALID');
  }
  const parts = token.split('.');
  if (parts.length !== 2 || !parts[0] || !/^[a-f0-9]{64}$/.test(parts[1])) {
    throw invitationError('邀请参数无效', 400, 'INVITATION_INVALID');
  }
  const expected = Buffer.from(sign(parts[0], secret));
  const actual = Buffer.from(parts[1]);
  if (!crypto.timingSafeEqual(actual, expected)) {
    throw invitationError('邀请签名无效，请获取新的邀请海报', 403, 'INVITATION_INVALID');
  }

  let payload;
  try {
    payload = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'));
  } catch {
    throw invitationError('邀请参数无效', 400, 'INVITATION_INVALID');
  }
  if (!payload || Object.getPrototypeOf(payload) !== Object.prototype ||
      Object.keys(payload).length !== 7 || payload.v !== 1 || payload.typ !== INVITATION_TYPE ||
      !Number.isSafeInteger(payload.fid) || payload.fid <= 0 ||
      !Number.isSafeInteger(payload.uid) || payload.uid <= 0 ||
      !Number.isSafeInteger(payload.iat) || !Number.isSafeInteger(payload.exp) ||
      typeof payload.nonce !== 'string' || !/^[A-Za-z0-9_-]{22}$/.test(payload.nonce)) {
    throw invitationError('邀请参数无效', 400, 'INVITATION_INVALID');
  }
  const nowSeconds = Math.floor(now.getTime() / 1000);
  if (payload.exp <= payload.iat || payload.exp - payload.iat > MAX_TTL_SECONDS ||
      payload.iat > nowSeconds + MAX_FUTURE_SKEW_SECONDS) {
    throw invitationError('邀请有效期无效', 403, 'INVITATION_INVALID');
  }
  if (payload.exp <= nowSeconds) {
    throw invitationError('邀请已过期，请联系家族成员重新生成海报', 410, 'INVITATION_EXPIRED');
  }
  return {
    familyId: payload.fid,
    inviterId: payload.uid,
    issuedAt: payload.iat,
    expiresAt: payload.exp,
    nonce: payload.nonce,
  };
}

/** @return {string} */
function sign(encodedPayload, secret) {
  return crypto.createHmac('sha256', secret).update(encodedPayload, 'ascii').digest('hex');
}

/** @return {Error} */
function invitationError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

module.exports = { createInvitation, verifyInvitation, MAX_TTL_SECONDS };
