/**
 * 开发种子数据：一个演示家族「张家家谱」+ 三代成员。
 * 用法：npm run seed
 */
process.env.DATABASE_PATH = process.env.DATABASE_PATH || './data/family-tree-seed.db';

const db = require('./connection');

const userInfo = db.prepare(
  `INSERT INTO users (openid, nickname, avatar_url, last_login_at)
   VALUES ('dev-seed-admin', '管理员', NULL, datetime('now'))`
).run();
const userId = userInfo.lastInsertRowid;

const famInfo = db.prepare(
  `INSERT INTO families (name, description, created_by) VALUES (?, ?, ?)`
).run('张家家谱', '演示家族数据', userId);
const familyId = famInfo.lastInsertRowid;

db.prepare(
  `INSERT INTO family_members (family_id, member_id, user_id, role) VALUES (?, NULL, ?, 'admin')`
).run(familyId, userId);

const insertMember = db.prepare(
  `INSERT INTO members (family_id, name, gender, birth_date, birthplace, current_location,
                        father_id, mother_id, spouse_id, generation, created_by, updated_by)
   VALUES (@family_id, @name, @gender, @birth_date, @birthplace, @current_location,
           @father_id, @mother_id, @spouse_id, @generation, @created_by, @updated_by)`
);

function addMember(data) {
  const info = insertMember.run({
    family_id: familyId,
    name: null, gender: null, birth_date: null, birthplace: '河北保定',
    current_location: '北京', father_id: null, mother_id: null, spouse_id: null,
    generation: 1, created_by: userId, updated_by: userId,
    ...data,
  });
  return info.lastInsertRowid;
}

// 第一代
const g1f = addMember({ name: '张德厚', gender: 'male', birth_date: '1938-03-12' });
const g1m = addMember({ name: '李秀兰', gender: 'female', birth_date: '1941-07-01' });
db.prepare('UPDATE members SET spouse_id = ? WHERE id = ?').run(g1m, g1f);
db.prepare('UPDATE members SET spouse_id = ? WHERE id = ?').run(g1f, g1m);

// 第二代
const g2a = addMember({ name: '张建国', gender: 'male', birth_date: '1962-05-20', father_id: g1f, mother_id: g1m, generation: 2 });
const g2b = addMember({ name: '张建华', gender: 'male', birth_date: '1965-09-15', father_id: g1f, mother_id: g1m, generation: 2 });
const g2c = addMember({ name: '张淑芬', gender: 'female', birth_date: '1968-11-03', father_id: g1f, mother_id: g1m, generation: 2 });

// 第三代
addMember({ name: '张伟', gender: 'male', birth_date: '1990-01-28', father_id: g2a, generation: 3 });
addMember({ name: '张敏', gender: 'female', birth_date: '1993-06-17', father_id: g2a, generation: 3 });
addMember({ name: '张强', gender: 'male', birth_date: '1995-12-05', father_id: g2b, generation: 3 });

console.log(`seed 完成：家族 #${familyId}，用户 #${userId}`);
console.log('登录方式：POST /api/auth/login，code 用 "dev-seed-admin"（需 DEV_AUTH=1）');
