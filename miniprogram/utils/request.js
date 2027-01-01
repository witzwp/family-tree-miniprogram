/**
 * HTTP 请求封装：Promise 化 wx.request，自动附带 token，
 * 统一返回后端响应包 { code, message, data }。
 */
const config = require('../config');

/**
 * Reads the stored auth token.
 * @return {string}
 */
function getToken() {
  return wx.getStorageSync(config.tokenKey) || '';
}

/**
 * Saves the auth token.
 * @param {string} token
 */
function setToken(token) {
  wx.setStorageSync(config.tokenKey, token || '');
}

/** Removes the stored auth token (logout). */
function removeTokenStorage() {
  wx.removeStorageSync(config.tokenKey);
}

/**
 * Core request wrapper.
 * @param {Object} options - { method, path, data, query }
 * @return {Promise<Object>} Resolves to the response body { code, message, data }.
 */
function request({ method = 'GET', path, data, query }) {
  return new Promise((resolve, reject) => {
    const storedApiBaseUrl = wx.getStorageSync('apiBaseUrl');
    const apiBaseUrl = typeof storedApiBaseUrl === 'string' && /^https?:\/\//.test(storedApiBaseUrl)
      ? storedApiBaseUrl : config.apiBaseUrl;
    let url = apiBaseUrl.replace(/\/$/, '') + path;
    if (query) {
      const qs = Object.entries(query)
        .filter(([, v]) => v !== undefined && v !== null && v !== '')
        .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
        .join('&');
      if (qs) url += `?${qs}`;
    }

    const header = { 'Content-Type': 'application/json' };
    const token = getToken();
    if (token) header.Authorization = `Bearer ${token}`;

    wx.request({
      url,
      method,
      data,
      header,
      success: (res) => {
        if (res.statusCode >= 200 && res.statusCode < 300) {
          resolve(res.data);
        } else {
          const body = res.data || {};
          const err = new Error(body.message || `请求失败 (${res.statusCode})`);
          err.code = body.code ?? res.statusCode;
          err.statusCode = res.statusCode;
          err.data = body.data || null;
          reject(err);
        }
      },
      fail: (err) => {
        reject(new Error(err.errMsg || '网络请求失败'));
      },
    });
  });
}

module.exports = { request, getToken, setToken, removeTokenStorage };
