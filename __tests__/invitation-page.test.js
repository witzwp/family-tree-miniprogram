describe('邀请落地页与登录恢复', () => {
  let page;
  let storage;
  let requestCalls;
  let redirects;

  beforeEach(() => {
    jest.resetModules();
    storage = {};
    requestCalls = [];
    redirects = [];
    global.getApp = () => ({ globalData: { currentFamilyId: 1, familyInfo: { name: '测试家族' } }, switchFamily: jest.fn() });
    global.Page = definition => {
      page = definition;
      page.data = JSON.parse(JSON.stringify(definition.data));
      page.setData = update => { page.data = { ...page.data, ...update }; };
    };
    global.wx = {
      getStorageSync: key => storage[key],
      setStorageSync: (key, value) => { storage[key] = value; },
      removeStorageSync: key => { delete storage[key]; },
      request: options => { requestCalls.push(options); },
      redirectTo: options => redirects.push(options.url),
      showModal: jest.fn(), showToast: jest.fn(), navigateTo: jest.fn(), switchTab: jest.fn(),
    };
  });

  afterEach(() => {
    delete global.Page;
    delete global.wx;
    delete global.getApp;
  });

  test('打开邀请不自动加入；401 清理过期 token 并明确重新登录', async () => {
    require('../miniprogram/pages/family/poster');
    page.onLoad({ scene: 'a'.repeat(32) });
    expect(storage.pendingInvitationScene).toBe('a'.repeat(32));
    storage.authToken = 'expired';
    const loading = page.loadInvitation();
    const options = requestCalls.pop();
    expect(options.method).toBe('GET');
    expect(options.url).toContain('/invitations/');
    options.success({ statusCode: 401, data: { code: 401, message: '登录已过期' } });
    await loading;
    expect(page.data.status).toBe('login');
    expect(page.data.errorMessage).toContain('重新登录');
    expect(storage.authToken).toBeUndefined();
    expect(storage.pendingInvitationScene).toBe('a'.repeat(32));
    expect(requestCalls.some(call => call.method === 'POST')).toBe(false);
  });

  test('邀请登录页不清理 scene，已登录时返回原邀请', () => {
    storage.pendingInvitationScene = 'b'.repeat(32);
    global.getApp = () => ({ globalData: { isLoggedIn: true, isRegistered: true } });
    require('../miniprogram/pages/login/index');
    page.onLoad({ invitation: '1' });
    expect(storage.pendingInvitationScene).toBe('b'.repeat(32));
    expect(redirects).toEqual([`/pages/family/poster?scene=${'b'.repeat(32)}`]);
  });

  test('请求时读取独立验证 URL，不使用启动时旧模块地址', async () => {
    storage.apiBaseUrl = 'http://127.0.0.1:43871';
    storage.authToken = 'test-session';
    const { request } = require('../miniprogram/utils/request');
    const loading = request({ path: '/api/health' });
    expect(requestCalls[0].url).toBe('http://127.0.0.1:43871/api/health');
    expect(requestCalls[0].header.Authorization).toBe('Bearer test-session');
    requestCalls[0].success({ statusCode: 200, data: { code: 0 } });
    await expect(loading).resolves.toEqual({ code: 0 });
  });

  test('普通登录入口清理不同会话遗留的邀请 scene', () => {
    storage.pendingInvitationScene = 'old-scene';
    global.getApp = () => ({ globalData: { isLoggedIn: false } });
    require('../miniprogram/pages/login/index');
    page.onLoad({});
    expect(storage.pendingInvitationScene).toBeUndefined();
    expect(redirects).toEqual([]);
  });
});
