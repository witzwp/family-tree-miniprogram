/**
 * 成员服务：对应 server 的 /api/members。
 */
const { request } = require('../utils/request');

/** 创建成员 @param {Object} data */
function create(data) {
  return request({ method: 'POST', path: '/api/members', data });
}

/** 成员详情（含 relations） */
function get(id) {
  return request({ method: 'GET', path: `/api/members/${id}` });
}

/** 更新成员 @param {Object} data */
function update(id, data) {
  return request({ method: 'PUT', path: `/api/members/${id}`, data });
}

function remove(id) {
  return request({ method: 'DELETE', path: `/api/members/${id}` });
}

/**
 * 家谱树。
 * @param {Object} query - { familyId, rootId?, depth? }
 */
function getTree(query) {
  return request({ method: 'GET', path: '/api/members/tree', query });
}

/**
 * 搜索成员。
 * @param {Object} query - { familyId, keyword?, generation?, gender?, limit?, fuzzy? }
 */
function search(query) {
  return request({ method: 'GET', path: '/api/members/search', query });
}

/**
 * 家族统计。
 * @param {Object} query - { familyId }
 */
function getStats(query) {
  return request({ method: 'GET', path: '/api/members/stats', query });
}

module.exports = { create, get, update, remove, getTree, search, getStats };
