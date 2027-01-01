'use strict';

const crypto = require('crypto');
const db = require('../db/connection');
const config = require('../config');
const { createInvitation } = require('./invitationService');

/** Creates a signed, random 32-character scene and its server-side binding. */
function createInvitationRecord(familyId, userId) {
  // Reuse the strict TTL/configuration validation; the compact public scene is
  // separate from the full signed token used by the pure invitation primitive.
  const configurationToken = createInvitation({ familyId, userId, secret: config.invitationSecret });
  const payload = JSON.parse(Buffer.from(configurationToken.split('.')[0], 'base64url').toString());
  const publicId = crypto.randomBytes(24).toString('base64url');
  const signature = signScene(publicId, familyId, userId, payload.exp, config.invitationSecret);
  db.prepare(
    `INSERT INTO family_invitations (public_id, family_id, inviter_id, signature, expires_at)
     VALUES (?, ?, ?, ?, ?)`
  ).run(publicId, familyId, userId, signature, payload.exp);
  return { publicId, expiresAt: payload.exp };
}

/** Returns only the minimum safe invitation details after server authentication. */
function resolveInvitation(publicId, expectedFamilyId) {
  if (typeof publicId !== 'string' || !/^[A-Za-z0-9_-]{32}$/.test(publicId)) {
    throw invitationError('邀请参数无效', 400, 'INVITATION_INVALID');
  }
  const invitation = db.prepare(
    `SELECT public_id AS publicId, family_id AS familyId, inviter_id AS inviterId,
            signature, expires_at AS expiresAt
     FROM family_invitations WHERE public_id = ?`
  ).get(publicId);
  if (!invitation) {
    throw invitationError('邀请不存在或已失效', 410, 'INVITATION_EXPIRED');
  }
  const expected = Buffer.from(signScene(
    invitation.publicId, invitation.familyId, invitation.inviterId,
    invitation.expiresAt, config.invitationSecret
  ));
  const actual = Buffer.from(invitation.signature);
  if (actual.length !== expected.length || !crypto.timingSafeEqual(actual, expected)) {
    throw invitationError('邀请签名无效，请获取新的邀请海报', 403, 'INVITATION_INVALID');
  }
  if (invitation.expiresAt <= Math.floor(Date.now() / 1000)) {
    throw invitationError('邀请已过期，请联系家族成员重新生成海报', 410, 'INVITATION_EXPIRED');
  }
  if (expectedFamilyId !== undefined && invitation.familyId !== expectedFamilyId) {
    throw invitationError('邀请与家族不匹配', 403, 'INVITATION_INVALID');
  }
  const inviter = db.prepare(
    'SELECT 1 AS active FROM family_members WHERE family_id = ? AND user_id = ?'
  ).get(invitation.familyId, invitation.inviterId);
  if (!inviter) {
    throw invitationError('邀请人已退出家族，此邀请不可使用', 403, 'INVITER_NOT_MEMBER');
  }
  const family = db.prepare('SELECT name FROM families WHERE id = ?').get(invitation.familyId);
  if (!family) throw invitationError('家族不存在', 404);
  return { publicId, familyId: invitation.familyId, expiresAt: invitation.expiresAt, familyName: family.name };
}

/** Membership changes only on this explicit action, using the verified scene's family. */
function joinFamily(userId, publicId) {
  return db.transaction(() => {
    const invitation = resolveInvitation(publicId);
    const existing = db.prepare(
      'SELECT 1 AS present FROM family_members WHERE family_id = ? AND user_id = ?'
    ).get(invitation.familyId, userId);
    if (existing) {
      return { code: 'ALREADY_MEMBER', message: '您已是该家族成员，无需重复加入', familyId: invitation.familyId };
    }
    db.prepare(
      `INSERT INTO family_members (family_id, member_id, user_id, role)
       VALUES (?, NULL, ?, 'member')`
    ).run(invitation.familyId, userId);
    return { code: 'JOINED', message: '已加入家族', familyId: invitation.familyId };
  })();
}

/** @return {string} */
function signScene(publicId, familyId, userId, expiresAt, secret) {
  if (!secret || secret.length < 32) {
    throw invitationError('邀请签名配置不可用', 503, 'INVITATION_UNAVAILABLE');
  }
  return crypto.createHmac('sha256', secret)
    .update(`family-invite-v1\n${publicId}\n${familyId}\n${userId}\n${expiresAt}`)
    .digest('base64url');
}

/** @return {Error} */
function invitationError(message, status, code) {
  return Object.assign(new Error(message), { status, code });
}

module.exports = { createInvitationRecord, resolveInvitation, joinFamily };
