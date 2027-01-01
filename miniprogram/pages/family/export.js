// Current-family structured archive export (Excel/PDF).
const app = getApp()
const familyService = require('../../services/family')

Page({
  data: {
    families: [],
    currentFamilyId: null,
    familyName: '',
    format: 'xlsx',
    includeContacts: false,
    loading: true,
    loadError: '',
    status: 'idle', // idle / generating / ready / failed
    statusText: '',
    fileName: '',
    expiresAt: '',
    canShareFile: false,
    workingAction: '',
    taskId: '',
  },

  onLoad() {
    const supported = Boolean(wx.canIUse && wx.canIUse('shareFileMessage'))
    this.downloadUrl = ''
    this.tempFilePath = ''
    this.taskId = ''
    this.pollTimer = null
    this.setData({ canShareFile: supported })
    this.loadFamilies()
  },

  async onShow() {
    // The selector keeps this page alive; re-read the current family on return.
    if (this.data.currentFamilyId !== Number(app.globalData.currentFamilyId || 0)) {
      this.resetResult()
    }
    return this.loadFamilies()
  },

  onUnload() {
    this.stopPolling()
  },

  goToSelectFamily() {
    wx.navigateTo({ url: '/pages/family/select' })
  },

  async loadFamilies() {
    const requestId = (this.familyRequestId || 0) + 1
    this.familyRequestId = requestId
    this.setData({ loading: true, loadError: '' })
    try {
      const res = await familyService.getFamilies()
      if (requestId !== this.familyRequestId) return
      const families = res.data || []
      const currentFamilyId = Number(app.globalData.currentFamilyId)
      const selected = families.find(item => Number(item.id) === currentFamilyId)
      this.setData({
        families,
        currentFamilyId: selected ? selected.id : null,
        familyName: selected ? selected.name : '',
        loading: false,
      })
    } catch (err) {
      if (requestId !== this.familyRequestId) return
      this.setData({ loading: false, loadError: err.message || '家族列表加载失败' })
    }
  },

  selectFormat(e) {
    if (this.data.status === 'generating') return
    this.setData({ format: e.currentTarget.dataset.format === 'pdf' ? 'pdf' : 'xlsx' })
    this.resetResult()
  },

  toggleContacts(e) {
    if (this.data.status === 'generating') {
      this.setData({ includeContacts: this.data.includeContacts })
      return
    }
    this.setData({ includeContacts: Boolean(e.detail.value) })
    this.resetResult()
  },

  resetResult() {
    this.stopPolling()
    this.taskId = ''
    this.downloadUrl = ''
    this.tempFilePath = ''
    this.setData({ status: 'idle', statusText: '', fileName: '', expiresAt: '', workingAction: '', taskId: '' })
  },

  async startExport() {
    if (this.data.status === 'generating') return
    if (!this.data.currentFamilyId) {
      wx.showToast({ title: '请先选择当前家族', icon: 'none' })
      return
    }
    if (this.data.includeContacts) {
      const confirmed = await new Promise(resolve => {
        wx.showModal({
          title: '再次确认隐私影响',
          content: '文件将包含当前家族成员的手机号和微信号。转发后无法撤回接收方已获得的副本，请仅在可信赖的范围内使用。是否继续？',
          confirmText: '确认导出',
          cancelText: '取消',
          success: res => resolve(res.confirm),
          fail: () => resolve(false),
        })
      })
      if (!confirmed) return
    }
    const globalFamilyId = Number(app.globalData.currentFamilyId || 0)
    if (!globalFamilyId || this.data.currentFamilyId !== globalFamilyId) {
      this.resetResult()
      await this.loadFamilies()
      wx.showToast({ title: '当前家族已更新，请确认后再生成', icon: 'none' })
      return
    }
    this.stopPolling()
    this.setData({ status: 'generating', statusText: '正在生成文件，请稍候…', fileName: '', workingAction: '' })
    try {
      const res = await familyService.createExport({
        familyId: this.data.currentFamilyId,
        format: this.data.format,
        includeContacts: this.data.includeContacts,
      })
      this.taskId = res.data.id
      this.setData({ taskId: res.data.id })
      this.pollTask()
    } catch (err) {
      this.showFailure(err)
    }
  },

  async pollTask() {
    if (!this.taskId) return
    try {
      const res = await familyService.getExport(this.taskId)
      const task = res.data
      if (task.status === 'ready') {
        const download = await familyService.getExportDownloadUrl(this.taskId)
        this.downloadUrl = download.data.downloadUrl
        this.tempFilePath = ''
        this.setData({
          status: 'ready', statusText: '文件已生成，请打开或转发。',
          fileName: task.fileName, expiresAt: task.expiresAt,
        })
        this.stopPolling()
        return
      }
      if (task.status === 'failed' || task.status === 'revoked') {
        throw new Error(task.errorMessage || '生成失败，请重试')
      }
      this.setData({ status: 'generating', statusText: '正在生成文件，请稍候…' })
      this.pollTimer = setTimeout(() => this.pollTask(), 600)
    } catch (err) {
      this.showFailure(err)
    }
  },

  stopPolling() {
    if (this.pollTimer) clearTimeout(this.pollTimer)
    this.pollTimer = null
  },

  showFailure(err) {
    this.stopPolling()
    this.downloadUrl = ''
    this.tempFilePath = ''
    this.setData({ status: 'failed', statusText: err.message || '生成失败，请重试', workingAction: '' })
  },

  retryExport() {
    this.resetResult()
    this.startExport()
  },

  /** Download requires both the current session and the opaque single-purpose token. */
  downloadArchive() {
    if (!this.downloadUrl) return Promise.reject(new Error('请先生成导出文件'))
    const config = require('../../config')
    const { getToken } = require('../../utils/request')
    return new Promise((resolve, reject) => {
      wx.downloadFile({
        url: config.apiBaseUrl + this.downloadUrl,
        header: { Authorization: `Bearer ${getToken()}` },
        success: res => {
          if (res.statusCode === 200 && res.tempFilePath) resolve(res.tempFilePath)
          else {
            const err = new Error(res.statusCode === 410 ? '下载已过期，请重新生成' : `下载失败 (${res.statusCode || '网络错误'})`)
            err.statusCode = res.statusCode
            reject(err)
          }
        },
        fail: err => reject(new Error(err.errMsg || '下载失败，请检查网络')),
      })
    })
  },

  async ensureFile(action) {
    if (this.tempFilePath) return this.tempFilePath
    this.setData({ workingAction: action, statusText: '正在下载文件，请稍候…' })
    try {
      this.tempFilePath = await this.downloadArchive()
      this.setData({ statusText: '文件已下载，正在调起微信…' })
      return this.tempFilePath
    } catch (err) {
      this.tempFilePath = ''
      this.setData({ status: err.statusCode === 410 ? 'failed' : 'ready', statusText: err.message, workingAction: '' })
      throw err
    }
  },

  async openExport() {
    try {
      const filePath = await this.ensureFile('open')
      await new Promise((resolve, reject) => {
        wx.openDocument({
          filePath,
          fileType: this.data.format,
          showMenu: true,
          success: resolve,
          fail: err => reject(new Error(err.errMsg || '微信无法打开此文件')),
        })
      })
      this.setData({ status: 'ready', statusText: '已在微信打开；可点右上角菜单保存或转发。', workingAction: '' })
    } catch (err) {
      this.setData({ statusText: `未能打开：${err.message}`, workingAction: '' })
    }
  },

  async shareExport() {
    if (!this.data.canShareFile) {
      wx.showModal({
        title: '当前微信不支持直接转发',
        content: '请升级微信后重试；或点“打开文件”，使用右上角菜单保存/转发。',
        showCancel: false,
      })
      return
    }
    try {
      const filePath = await this.ensureFile('share')
      await new Promise((resolve, reject) => {
        wx.shareFileMessage({
          filePath,
          fileName: this.data.fileName,
          success: resolve,
          fail: err => reject(new Error(err.errMsg || '未能调起文件转发')),
        })
      })
      // success only means WeChat accepted the file-forward invocation.
      this.setData({ status: 'ready', statusText: '已调起文件转发，请在聊天中选择接收人。', workingAction: '' })
    } catch (err) {
      this.setData({ statusText: `未能转发：${err.message}。可打开文件后使用右上角菜单。`, workingAction: '' })
    }
  },

  showSaveHelp() {
    wx.showModal({
      title: '保存或转发文件',
      content: '先点“打开文件”，在微信预览页点右上角“···”，按实际菜单选择保存到手机、用其他应用打开或转发。若无法保存，可升级微信或改用“转发文件”发送到文件传输助手。',
      showCancel: false,
    })
  },

  revokeExport() {
    if (!this.taskId) return
    wx.showModal({
      title: '撤销临时下载？',
      content: '服务端临时文件将立即删除，已发出的下载链接将失效。已保存或转发的文件不受影响。',
      success: async res => {
        if (!res.confirm) return
        try {
          await familyService.revokeExport(this.taskId)
          this.resetResult()
          wx.showToast({ title: '临时下载已撤销', icon: 'none' })
        } catch (err) {
          wx.showToast({ title: err.message || '撤销失败', icon: 'none' })
        }
      },
    })
  },
})
