/**
 * 家族业务逻辑。
 */
const db = require('../db/connection');

/**
 * Lists families the user belongs to, with member counts.
 * @param {number} userId - User id.
 * @return {Array<Object>}
 */
function getFamilies(userId) {
  return db.prepare(
    `SELECT f.id, f.name, f.description, f.created_at AS createdAt,
            fm.role, fm.joined_at AS joinedAt,
            (SELECT COUNT(*) FROM members m WHERE m.family_id = f.id) AS memberCount
     FROM family_members fm
     JOIN families f ON f.id = fm.family_id
     WHERE fm.user_id = ?
     ORDER BY fm.joined_at`
  ).all(userId);
}

/**
 * Creates a family and adds the creator as admin (with an empty placeholder
 * member row bound to the user so the family is immediately usable).
 * @param {number} userId - Creator user id.
 * @param {string} name - Family name.
 * @param {string} [description] - Family description.
 * @return {{code: number, message: string, data?: Object}}
 */
function createFamily(userId, name, description) {
  if (!name || !name.trim()) {
    return { code: -1, message: '请输入家族名称' };
  }
  const info = db.prepare(
    `INSERT INTO families (name, description, created_by) VALUES (?, ?, ?)`
  ).run(name.trim(), description || null, userId);
  const familyId = info.lastInsertRowid;

  db.prepare(
    `INSERT INTO family_members (family_id, member_id, user_id, role)
     VALUES (?, NULL, ?, 'admin')`
  ).run(familyId, userId);

  return { code: 0, message: '创建成功', data: { id: familyId } };
}

/**
 * Gets family detail.
 * @param {number} userId - User id.
 * @param {number|string} familyId - Family id.
 * @return {{code: number, message?: string, data?: Object}}
 */
function getFamilyDetail(userId, familyId) {
  const family = db.prepare(
    `SELECT f.id, f.name, f.description, f.created_at AS createdAt,
            fm.role,
            (SELECT COUNT(*) FROM members m WHERE m.family_id = f.id) AS memberCount
     FROM families f
     LEFT JOIN family_members fm ON fm.family_id = f.id AND fm.user_id = ?
     WHERE f.id = ?`
  ).get(userId, familyId);
  if (!family) {
    return { code: -1, message: '家族不存在' };
  }
  return { code: 0, data: family };
}

module.exports = { getFamilies, createFamily, getFamilyDetail };
