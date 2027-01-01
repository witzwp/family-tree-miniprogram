const app = getApp();
const familyService = require('../../services/family');
const posterUtil = require('../../utils/poster-util');

Page({
  data: {
    mode: 'member',
    status: 'idle',
    errorMessage: '',
    posterData: null,
    imagePath: '',
    scene: '',
    invitation: null,
    joining: false,
    saving: false,
  },

  onLoad(options) {
    const scene = options && options.scene;
    if (scene) {
      this.setData({ mode: 'invite', scene });
      wx.setStorageSync('pendingInvitationScene', scene);
      this.loadInvitation();
      return;
    }
    if (!app.globalData.currentFamilyId) {
      this.setData({ status: 'error', errorMessage: '请先选择家族' });
      return;
    }
    this.loadPosterPreview();
  },

  onShow() {
    if (this.data.mode === 'invite' && this.data.scene &&
        wx.getStorageSync('authToken') && !this.data.invitation && this.data.status !== 'loading') {
      this.loadInvitation();
    }
  },

  onUnload() {
    if (this.data.mode === 'invite') wx.removeStorageSync('pendingInvitationScene');
  },

  loadPosterPreview() {
    const familyName = (app.globalData.familyInfo && app.globalData.familyInfo.name) || '';
    this.setData({
      status: 'preview',
      errorMessage: '',
      imagePath: '',
      posterData: {
        familyName,
        invitationText: '家是最温暖的归处，邀请您加入我们的家族',
        entryInstructions: '使用微信长按识别小程序码，查看邀请后确认加入',
        defaultAvatar: '/images/default-avatar.png',
      },
    });
  },

  async generatePoster() {
    const familyId = app.globalData.currentFamilyId;
    if (this.data.status === 'loading' || !familyId) return;
    this.setData({ status: 'loading', errorMessage: '', imagePath: '' });
    try {
      const result = await familyService.createInvitationPoster(familyId);
      if (result.code !== 0 || !result.data || !result.data.available || !result.data.qrCodeDataUrl) {
        throw new Error('未获得可用的小程序码，未生成海报');
      }
      const posterData = result.data;
      this.setData({ posterData });
      const imagePath = await this.renderPoster(posterData);
      this.setData({ imagePath, status: 'ready' });
    } catch (error) {
      const data = error.data;
      if (data && data.familyName) {
        this.setData({
          posterData: {
            familyName: data.familyName,
            invitationText: data.invitationText,
            entryInstructions: data.entryInstructions,
            defaultAvatar: data.defaultAvatar || '/images/default-avatar.png',
          },
        });
      }
      this.setData({ status: 'error', imagePath: '', errorMessage: error.message || '生成失败，请重试' });
    }
  },

  /** Canvas is DPR-scaled while drawing in logical pixels; QR is never stretched. */
  renderPoster(data) {
    return new Promise((resolve, reject) => {
      wx.createSelectorQuery().in(this).select('#posterCanvas')
        .fields({ node: true, size: true }).exec(async result => {
          try {
            if (!result || !result[0] || !result[0].node) throw new Error('Canvas 不可用，请更新微信后重试');
            const canvas = result[0].node;
            const ctx = canvas.getContext('2d');
            const systemInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync();
            const dpr = systemInfo.pixelRatio || 1;
            canvas.width = Math.round(posterUtil.POSTER_WIDTH * dpr);
            canvas.height = Math.round(posterUtil.POSTER_HEIGHT * dpr);
            ctx.scale(dpr, dpr);
            const qrImage = canvas.createImage();
            await new Promise((loadResolve, loadReject) => {
              qrImage.onload = loadResolve;
              qrImage.onerror = () => loadReject(new Error('小程序码图片加载失败'));
              qrImage.src = data.qrCodeDataUrl;
            });
            posterUtil.drawPoster(ctx, data, qrImage);
            wx.canvasToTempFilePath({
              canvas,
              destWidth: canvas.width,
              destHeight: canvas.height,
              success: ({ tempFilePath }) => tempFilePath ? resolve(tempFilePath) : reject(new Error('海报图片生成失败')),
              fail: error => reject(new Error(error.errMsg || '海报图片生成失败')),
            });
          } catch (error) {
            reject(error);
          }
        });
    });
  },

  async loadInvitation() {
    if (!wx.getStorageSync('authToken')) {
      this.setData({ status: 'login', errorMessage: '登录后可查看邀请，登录和预览不会自动加入家族' });
      return;
    }
    this.setData({ status: 'loading', errorMessage: '' });
    try {
      const result = await familyService.getInvitation(this.data.scene);
      if (result.code !== 0 || !result.data) throw new Error('邀请信息不可用');
      const invitation = {
        familyName: result.data.familyName,
        alreadyMember: result.data.alreadyMember,
        expiryText: posterUtil.formatDate(result.data.expiresAt),
      };
      this.setData({ invitation, status: 'invitation' });
    } catch (error) {
      if (error.statusCode === 401) {
        wx.removeStorageSync('authToken');
        wx.setStorageSync('pendingInvitationScene', this.data.scene);
        this.setData({ status: 'login', errorMessage: '登录已过期，请重新登录查看邀请；预览不会自动加入家族' });
        return;
      }
      this.setData({ status: 'error', errorMessage: error.message || '邀请加载失败，请重试' });
    }
  },

  goToLogin() {
    wx.setStorageSync('pendingInvitationScene', this.data.scene);
    wx.navigateTo({ url: '/pages/login/index?invitation=1' });
  },

  async confirmJoin() {
    if (this.data.joining || !this.data.invitation || this.data.invitation.alreadyMember) return;
    const confirmed = await new Promise(resolve => {
      wx.showModal({
        title: '确认加入家族',
        content: `仅确认后加入「${this.data.invitation.familyName}」，是否继续？`,
        confirmText: '确认加入',
        success: result => resolve(result.confirm),
        fail: () => resolve(false),
      });
    });
    if (!confirmed) return;
    this.setData({ joining: true });
    try {
      const result = await familyService.acceptInvitation(this.data.scene);
      if (result.code !== 0) throw new Error(result.message || '加入失败');
      wx.removeStorageSync('pendingInvitationScene');
      this.setData({
        invitation: { ...this.data.invitation, alreadyMember: true },
        joining: false,
      });
      wx.showToast({ title: result.message || '已加入家族', icon: 'none' });
      app.switchFamily(result.data.familyId);
    } catch (error) {
      this.setData({ joining: false, errorMessage: error.message || '加入失败，请重试' });
      wx.showToast({ title: error.message || '加入失败，请重试', icon: 'none' });
    }
  },

  goToFamily() {
    wx.switchTab({ url: '/pages/family/tree' });
  },

  async savePoster() {
    if (this.data.saving || !this.data.imagePath || this.data.status !== 'ready') return;
    this.setData({ saving: true });
    try {
      await this.saveToAlbum();
      wx.showToast({ title: '已保存到相册', icon: 'success' });
    } catch (error) {
      if (this.isAlbumAuthorizationError(error)) {
        const openSettings = await new Promise(resolve => {
          wx.showModal({
            title: '需要相册权限',
            content: '您已拒绝保存到相册。请前往设置开启相册写入权限后重试；未授权时不会提示保存成功。',
            confirmText: '去设置',
            success: result => resolve(result.confirm),
            fail: () => resolve(false),
          });
        });
        if (openSettings) {
          const settings = await this.openSettings();
          if (settings.authSetting && settings.authSetting['scope.writePhotosAlbum']) {
            try {
              await this.saveToAlbum();
              wx.showToast({ title: '已保存到相册', icon: 'success' });
            } catch (retryError) {
              wx.showToast({ title: retryError.errMsg || '保存失败，请重试', icon: 'none' });
            }
          } else {
            wx.showToast({ title: '未开启相册权限，图片未保存', icon: 'none' });
          }
        }
      } else if (!String(error.errMsg || '').includes('cancel')) {
        wx.showToast({ title: error.errMsg || error.message || '保存失败，请重试', icon: 'none' });
      }
    } finally {
      this.setData({ saving: false });
    }
  },

  saveToAlbum() {
    return new Promise((resolve, reject) => {
      wx.saveImageToPhotosAlbum({ filePath: this.data.imagePath, success: resolve, fail: reject });
    });
  },

  openSettings() {
    return new Promise(resolve => {
      wx.openSetting({ success: resolve, fail: () => resolve({ authSetting: {} }) });
    });
  },

  isAlbumAuthorizationError(error) {
    const message = String((error && error.errMsg) || '');
    return /auth|deny|authorize|permission/i.test(message);
  },
});
