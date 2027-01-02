/**
 * 成员业务逻辑：CRUD、家谱树、搜索、统计。
 * 响应统一使用 { code, message, data }，成员主键字段为 id。
 */
const db = require('../db/connection');

const MEMBER_FIELDS = [
  'family_id', 'user_id', 'name', 'gender', 'birth_date', 'death_date',
  'birthplace', 'current_location', 'phone', 'wechat_id', 'avatar', 'bio',
  'father_id', 'mother_id', 'spouse_id', 'generation', 'created_by',
  'updated_by', 'is_verified', 'updated_at',
];

/**
 * Serializes a member row: id 主键 + camelCase 字段名（对齐前端约定）。
 * @param {Object} row - members 表行。
 * @return {Object}
 */
function serialize(row) {
  if (!row) return null;
  const out = { id: row.id };
  for (const [key, value] of Object.entries(row)) {
    if (key === 'id') continue;
    const camel = key.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    out[camel] = key === 'is_verified' ? Boolean(value) : value;
  }
  return out;
}

/**
 * Resolves the family to operate on: explicit familyId, else the user's first family.
 * @param {number} userId - User id.
 * @param {number|string|undefined} familyId - Requested family id.
 * @return {number|null}
 */
function resolveFamilyId(userId, familyId) {
  if (familyId) {
    const id = Number(familyId);
    return Number.isInteger(id) ? id : null;
  }
  const row = db.prepare(
    'SELECT family_id FROM family_members WHERE user_id = ? ORDER BY joined_at LIMIT 1'
  ).get(userId);
  return row ? row.family_id : null;
}

/**
 * Creates a member.
 * @param {number} userId - Creator user id.
 * @param {Object} data - Member fields.
 * @return {{code: number, message: string, data?: Object}}
 */
function createMember(userId, data) {
  const familyId = resolveFamilyId(userId, data.familyId);
  if (!familyId) {
    return { code: -1, message: '请先选择或创建一个家族' };
  }

  let generation = 1;
  const parentId = data.fatherId || data.motherId;
  if (parentId) {
    const parent = db.prepare('SELECT generation FROM members WHERE id = ?').get(parentId);
    if (parent) generation = (parent.generation || 1) + 1;
  }

  const fields = MEMBER_FIELDS.filter((f) => f !== 'updated_at');
  const values = fields.map((f) => {
    const key = f.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    if (f === 'family_id') return familyId;
    if (f === 'user_id') return data.userId || null;
    if (f === 'generation') return generation;
    if (f === 'created_by') return userId;
    if (f === 'updated_by') return userId;
    if (f === 'is_verified') return 0;
    const v = data[key];
    return v === undefined ? null : v;
  });

  const sql = `INSERT INTO members (${fields.join(', ')}, updated_at)
               VALUES (${fields.map(() => '?').join(', ')}, datetime('now'))`;
  const info = db.prepare(sql).run(...values);
  return { code: 0, message: '创建成功', data: { id: info.lastInsertRowid } };
}

/**
 * Gets a member detail with relations.
 * @param {number|string} id - Member id.
 * @return {{code: number, message?: string, data?: Object}}
 */
function getMember(id, userId) {
  const member = db.prepare('SELECT * FROM members WHERE id = ?').get(id);
  if (!member) {
    return { code: -1, message: '成员不存在' };
  }
  if (userId !== undefined) {
    const access = db.prepare('SELECT 1 AS ok FROM family_members WHERE user_id = ? AND family_id = ?')
      .get(userId, member.family_id);
    if (!access) return { code: 403, message: '无权访问该成员' };
  }

  const relations = {};
  for (const rel of ['father', 'mother', 'spouse']) {
    const relId = member[`${rel}_id`];
    if (relId) {
      relations[rel] = serialize(db.prepare('SELECT * FROM members WHERE id = ? AND family_id = ?').get(relId, member.family_id));
    }
  }
  relations.children = db.prepare(
    'SELECT * FROM members WHERE (father_id = ? OR mother_id = ?) AND family_id = ?'
  ).all(id, id, member.family_id).map(serialize);

  return { code: 0, data: { ...serialize(member), relations } };
}

/**
 * Updates a member.
 * @param {number} userId - Operator user id.
 * @param {number|string} id - Member id.
 * @param {Object} data - Fields to update.
 * @return {{code: number, message: string}}
 */
function updateMember(userId, id, data) {
  const existing = db.prepare('SELECT id, family_id FROM members WHERE id = ?').get(id);
  if (!existing) {
    return { code: -1, message: '成员不存在' };
  }
  if (!db.prepare('SELECT 1 AS ok FROM family_members WHERE user_id = ? AND family_id = ?').get(userId, existing.family_id)) {
    return { code: 403, message: '无权修改该成员' };
  }
  if (data.familyId !== undefined && Number(data.familyId) !== existing.family_id) {
    return { code: -1, message: '不允许转移成员家族' };
  }
  for (const key of ['fatherId', 'motherId', 'spouseId']) {
    if (data[key] && !db.prepare('SELECT id FROM members WHERE id = ? AND family_id = ?').get(data[key], existing.family_id)) {
      return { code: -1, message: '关系成员必须属于同一家族' };
    }
  }

  const updates = {};
  for (const f of MEMBER_FIELDS) {
    const key = f.replace(/_([a-z])/g, (_, c) => c.toUpperCase());
    if (f === 'is_verified') {
      if (data[key] !== undefined) updates[f] = data[key] ? 1 : 0;
    } else if (data[key] !== undefined) {
      updates[f] = data[key];
    }
  }

  if (updates.father_id || updates.mother_id) {
    const parentId = updates.father_id || updates.mother_id;
    const parent = db.prepare('SELECT generation FROM members WHERE id = ? AND family_id = ?').get(parentId, existing.family_id);
    if (parent) updates.generation = (parent.generation || 1) + 1;
  }
  updates.updated_by = userId;
  updates.family_id = existing.family_id;

  const keys = Object.keys(updates);
  if (keys.length > 0) {
    const sql = `UPDATE members SET ${keys.map((k) => `${k} = ?`).join(', ')}, updated_at = datetime('now')
                 WHERE id = ?`;
    db.prepare(sql).run(...keys.map((k) => updates[k]), id);
  }
  return { code: 0, message: '更新成功' };
}

/**
 * Deletes a member. Members with children cannot be deleted.
 * @param {number} userId - Operator user id.
 * @param {number|string} id - Member id.
 * @return {{code: number, message: string}}
 */
function deleteMember(userId, id) {
  const existing = db.prepare('SELECT id, family_id FROM members WHERE id = ?').get(id);
  if (!existing) return { code: -1, message: '成员不存在' };
  if (!db.prepare('SELECT 1 AS ok FROM family_members WHERE user_id = ? AND family_id = ?').get(userId, existing.family_id)) {
    return { code: 403, message: '无权删除该成员' };
  }
  const children = db.prepare(
    'SELECT COUNT(*) AS n FROM members WHERE (father_id = ? OR mother_id = ?) AND family_id = ?'
  ).get(id, id, existing.family_id);
  if (children.n > 0) {
    return { code: -1, message: '该成员有子女，无法删除' };
  }
  // 解除他人对自己的引用
  const unlink = db.transaction(() => {
    db.prepare('UPDATE members SET father_id = NULL WHERE father_id = ? AND family_id = ?').run(id, existing.family_id);
    db.prepare('UPDATE members SET mother_id = NULL WHERE mother_id = ? AND family_id = ?').run(id, existing.family_id);
    db.prepare('UPDATE members SET spouse_id = NULL WHERE spouse_id = ? AND family_id = ?').run(id, existing.family_id);
    db.prepare('DELETE FROM members WHERE id = ? AND family_id = ?').run(id, existing.family_id);
  });
  unlink();
  return { code: 0, message: '删除成功' };
}

/**
 * Builds the family tree starting from a root member.
 * @param {number|string|undefined} familyId - Family id.
 * @param {number} userId - User id (for family fallback).
 * @param {number|string|undefined} rootId - Optional root member id.
 * @param {number} [depth=5] - Max depth.
 * @return {{code: number, message?: string, data?: Object|null}}
 */
function getFamilyTree(familyId, userId, rootId, depth = 5) {
  const famId = resolveFamilyId(userId, familyId);
  if (!famId) {
    return { code: -1, message: '请先选择家族' };
  }

  let startId = rootId ? Number(rootId) : null;
  if (startId) {
    const root = db.prepare('SELECT family_id FROM members WHERE id = ?').get(startId);
    if (root && root.family_id !== famId) return { code: 403, message: '无权访问该成员', data: null };
  }
  if (!startId) {
    const root = db.prepare(
      'SELECT id FROM members WHERE family_id = ? ORDER BY generation ASC, id ASC LIMIT 1'
    ).get(famId);
    startId = root ? root.id : null;
  }
  if (!startId) {
    return { code: 0, data: null };
  }

  const visited = new Set();
  const tree = buildTree(startId, 0, depth, visited, famId);
  return { code: 0, data: tree };
}

/**
 * Recursive tree builder.
 * @param {number} memberId - Current member id.
 * @param {number} currentDepth - Current depth.
 * @param {number} maxDepth - Max depth.
 * @param {Set<number>} visited - Visited member ids.
 * @return {Object|null}
 */
function buildTree(memberId, currentDepth, maxDepth, visited, familyId) {
  if (currentDepth >= maxDepth || visited.has(memberId)) return null;
  visited.add(memberId);

  const member = db.prepare('SELECT * FROM members WHERE id = ? AND family_id = ?').get(memberId, familyId);
  if (!member) return null;

  const children = db.prepare(
    'SELECT id FROM members WHERE (father_id = ? OR mother_id = ?) AND family_id = ?'
  ).all(memberId, memberId, familyId);

  return {
    id: member.id,
    name: member.name,
    gender: member.gender,
    generation: member.generation,
    avatar: member.avatar,
    children: children
      .map((c) => buildTree(c.id, currentDepth + 1, maxDepth, visited, familyId))
      .filter(Boolean),
  };
}

/**
 * Searches members within a family.
 * @param {number} userId - User id.
 * @param {Object} opts - Search options.
 * @return {{code: number, message?: string, data: Array}}
 */
function searchMembers(userId, opts) {
  const familyId = resolveFamilyId(userId, opts.familyId);
  if (!familyId) {
    return { code: -1, message: '请先选择家族', data: [] };
  }

  const conditions = ['family_id = ?'];
  const params = [familyId];

  const keyword = (opts.keyword || '').trim();
  if (keyword) {
    if (opts.fuzzy) {
      // 模糊：姓名包含关键词中所有字符（顺序不限）
      const chars = [...keyword].filter((c) => c.trim());
      for (const c of chars) {
        conditions.push('name LIKE ?');
        params.push(`%${c}%`);
      }
    } else {
      conditions.push('name LIKE ?');
      params.push(`%${keyword}%`);
    }
  }
  if (opts.generation) {
    conditions.push('generation = ?');
    params.push(Number(opts.generation));
  }
  if (opts.gender) {
    conditions.push('gender = ?');
    params.push(opts.gender);
  }

  const limit = Math.min(Number(opts.limit) || 50, 200);
  const rows = db.prepare(
    `SELECT * FROM members WHERE ${conditions.join(' AND ')} ORDER BY generation, id LIMIT ?`
  ).all(...params, limit);
  return { code: 0, data: rows.map(serialize) };
}

/**
 * Computes family statistics.
 * @param {number} userId - User id.
 * @param {number|string|undefined} familyId - Family id.
 * @return {{code: number, message?: string, data?: Object}}
 */
function getFamilyStats(userId, familyId) {
  const famId = resolveFamilyId(userId, familyId);
  if (!famId) {
    return { code: -1, message: '请先选择家族' };
  }

  const members = db.prepare('SELECT * FROM members WHERE family_id = ?').all(famId);

  const stats = {
    totalCount: members.length,
    generationCount: {},
    generationTotal: 0,
    genderCount: { male: 0, female: 0, unknown: 0 },
    locationCount: {},
    ageDistribution: {},
    birthYearRange: null,
    topSurnames: [],
    avgChildren: 0,
  };

  const birthYears = [];
  const surnameMap = {};
  let totalChildren = 0;
  let membersWithChildren = 0;
  const childCountStmt = db.prepare(
    'SELECT COUNT(*) AS n FROM members WHERE father_id = ? OR mother_id = ?'
  );

  for (const m of members) {
    stats.generationCount[m.generation] = (stats.generationCount[m.generation] || 0) + 1;

    if (m.gender === 'male' || m.gender === 'female') {
      stats.genderCount[m.gender] += 1;
    } else {
      stats.genderCount.unknown += 1;
    }

    if (m.current_location) {
      stats.locationCount[m.current_location] = (stats.locationCount[m.current_location] || 0) + 1;
    }

    const age = computeAge(m.birth_date, m.death_date);
    const group = getAgeGroup(age);
    stats.ageDistribution[group] = (stats.ageDistribution[group] || 0) + 1;

    const year = extractYear(m.birth_date);
    if (year) birthYears.push(year);

    if (m.name) {
      const surname = [...m.name][0];
      surnameMap[surname] = (surnameMap[surname] || 0) + 1;
    }

    const n = childCountStmt.get(m.id, m.id).n;
    if (n > 0) {
      totalChildren += n;
      membersWithChildren += 1;
    }
  }

  stats.generationTotal = Object.keys(stats.generationCount).length;

  if (birthYears.length > 0) {
    const min = Math.min(...birthYears);
    const max = Math.max(...birthYears);
    stats.birthYearRange = { min, max, span: max - min };
  }

  const entries = Object.entries(surnameMap).sort((a, b) => b[1] - a[1]).slice(0, 10);
  const maxCount = entries.length > 0 ? entries[0][1] : 1;
  stats.topSurnames = entries.map(([surname, count]) => ({
    surname,
    count,
    percent: Math.round((count / maxCount) * 100),
  }));

  stats.avgChildren = membersWithChildren > 0
    ? parseFloat((totalChildren / membersWithChildren).toFixed(2))
    : 0;

  return { code: 0, data: stats };
}

/**
 * Computes age in years.
 * @param {string|null} birthDate - YYYY-MM-DD.
 * @param {string|null} deathDate - YYYY-MM-DD.
 * @return {number|null}
 */
function computeAge(birthDate, deathDate) {
  const birth = parseDate(birthDate);
  if (!birth) return null;
  const end = parseDate(deathDate) || new Date();
  let age = end.getFullYear() - birth.getFullYear();
  const md = end.getMonth() - birth.getMonth();
  if (md < 0 || (md === 0 && end.getDate() < birth.getDate())) age--;
  return age;
}

/**
 * @param {number|null} age - Age.
 * @return {string} Group label.
 */
function getAgeGroup(age) {
  if (age == null) return '未知';
  if (age <= 18) return '0-18';
  if (age <= 30) return '19-30';
  if (age <= 45) return '31-45';
  if (age <= 60) return '46-60';
  if (age <= 80) return '61-80';
  return '80+';
}

/**
 * @param {string|null} v - Date-ish value.
 * @return {Date|null}
 */
function parseDate(v) {
  if (!v) return null;
  const d = new Date(v);
  return isNaN(d.getTime()) ? null : d;
}

/**
 * @param {string|null} v - Date-ish value.
 * @return {number|null}
 */
function extractYear(v) {
  const d = parseDate(v);
  return d ? d.getFullYear() : null;
}

module.exports = {
  createMember,
  getMember,
  updateMember,
  deleteMember,
  getFamilyTree,
  searchMembers,
  getFamilyStats,
  resolveFamilyId,
  serialize,
};
