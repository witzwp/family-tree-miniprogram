// pages/login/index.js
const authService = require('../../services/auth');
const { setToken } = require('../../utils/request');

Page({
  data: {
    isLoading: false,
    avatarUrl: '',
    nickname: '',
    canSubmit: false,
  },

  onLoad(options) {
    if (!(options && options.invitation)) wx.removeStorageSync('pendingInvitationScene');
    // 检查是否已登录
    const app = getApp();
    if (app.globalData.isLoggedIn) {
      if (options && options.invitation && wx.getStorageSync('pendingInvitationScene')) {
        wx.redirectTo({ url: `/pages/family/poster?scene=${encodeURIComponent(wx.getStorageSync('pendingInvitationScene'))}` });
      } else if (app.globalData.isRegistered) {
        wx.switchTab({ url: '/pages/family/tree' });
      } else {
        wx.redirectTo({ url: '/pages/welcome/index' });
      }
    }
  },

  onChooseAvatar(e) {
    const { avatarUrl } = e.detail;
    this.setData({ avatarUrl });
    this.updateCanSubmit();
  },

  onNicknameInput(e) {
    this.setData({ nickname: e.detail.value });
    this.updateCanSubmit();
  },

  updateCanSubmit() {
    this.setData({ canSubmit: Boolean(this.data.avatarUrl && this.data.nickname.trim()) });
  },

  handleLogin() {
    if (!this.data.canSubmit || this.data.isLoading) return;

    this.setData({ isLoading: true });

    wx.login({
      success: (res) => {
        if (!res.code) {
          wx.showToast({ title: '微信登录失败，请重试', icon: 'none' });
          this.setData({ isLoading: false });
          return;
        }

        authService.login({
          code: res.code,
          avatarUrl: this.data.avatarUrl,
          nickName: this.data.nickname.trim(),
        }).then((body) => {
          setToken(body.data.token);
          const app = getApp();
          app.setGlobalData('isLoggedIn', true);
          app.setGlobalData('userInfo', body.data.user);

          wx.showToast({ title: '登录成功', icon: 'success' });
          setTimeout(() => {
            const pendingScene = wx.getStorageSync('pendingInvitationScene');
            if (pendingScene) {
              wx.redirectTo({ url: `/pages/family/poster?scene=${encodeURIComponent(pendingScene)}` });
              return;
            }
            wx.redirectTo({ url: '/pages/welcome/index' });
          }, 800);
        }).catch((err) => {
          console.error('登录失败:', err);
          wx.showToast({ title: err.message || '登录失败，请重试', icon: 'none' });
        }).finally(() => {
          this.setData({ isLoading: false });
        });
      },
      fail: () => {
        wx.showToast({ title: '微信登录失败，请重试', icon: 'none' });
        this.setData({ isLoading: false });
      },
    });
  },
});
