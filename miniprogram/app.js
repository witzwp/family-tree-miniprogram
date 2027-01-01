const authService = require('./services/auth');
const familyService = require('./services/family');

App({
  globalData: {
    userInfo: null,
    memberInfo: null,
    familyInfo: null,
    currentFamilyId: null,
    isLoggedIn: false,
    isRegistered: false,
  },

  onLaunch() {
    // 从本地存储加载当前家族与 token
    const storedFamilyId = wx.getStorageSync('currentFamilyId');
    if (storedFamilyId) {
      this.globalData.currentFamilyId = storedFamilyId;
    }

    this.checkLoginStatus();
  },

  // 检查登录和注册状态
  checkLoginStatus() {
    const hasToken = Boolean(wx.getStorageSync('authToken'));
    if (!hasToken) {
      wx.redirectTo({ url: '/pages/login/index' });
      return;
    }

    authService.checkStatus().then((res) => {
      const { isRegistered, userInfo, memberInfo } = res.data;
      this.globalData.isLoggedIn = true;
      this.globalData.isRegistered = isRegistered;
      this.globalData.userInfo = userInfo;
      this.globalData.memberInfo = memberInfo;

      // 根据状态决定跳转（仅 launch 首页时）
      const pages = getCurrentPages();
      if (pages.length > 0 && pages[0].route !== 'pages/login/index') return;

      if (!isRegistered) {
        wx.redirectTo({ url: '/pages/welcome/index' });
      }
    }).catch((err) => {
      console.error('检查登录状态失败:', err);
      if (err.statusCode === 401) {
        wx.removeStorageSync('authToken');
        wx.redirectTo({ url: '/pages/login/index' });
      }
    });
  },

  // 更新全局数据
  setGlobalData(key, value) {
    this.globalData[key] = value;
  },

  /**
   * Switches the current active family.
   * @param {string} familyId - The family ID to switch to.
   */
  switchFamily(familyId) {
    this.globalData.currentFamilyId = familyId;
    wx.setStorageSync('currentFamilyId', familyId);

    familyService.getFamilyDetail(familyId).then((res) => {
      this.globalData.familyInfo = res.data;
    }).catch((err) => {
      console.error('加载家族详情失败:', err);
    });
  },
});
