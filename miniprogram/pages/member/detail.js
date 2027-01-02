// pages/member/detail.js
const app = getApp()
const memberService = require('../../services/member')

Page({
  data: {
    memberId: null,
    member: {},
    relations: {},
    siblings: [],
    isSelf: false,
    isFamilyMember: false,
    currentFamilyId: null,
  },

  onLoad(options) {
    const { id } = options
    if (!id) {
      wx.showToast({ title: '参数错误', icon: 'none' })
      wx.navigateBack()
      return
    }

    this.setData({
      memberId: id,
      currentFamilyId: app.globalData.currentFamilyId,
    })
    this.loadMemberDetail(id)
  },

  onShow() {
    const familyId = app.globalData.currentFamilyId
    if (familyId !== this.data.currentFamilyId) {
      this.setData({ currentFamilyId: familyId })
      // If family changed, go back since member may not belong to new family
      wx.navigateBack()
    }
  },

  // 加载成员详情
  loadMemberDetail(id) {
    wx.showLoading({ title: '加载中...' })

    memberService.get(id).then((res) => {
      wx.hideLoading()

      if (res.code === 0) {
        const { data } = res
        const isAuthorizedMember = Boolean(data && data.familyId)
        this.setData({
          member: data,
          isFamilyMember: isAuthorizedMember,
          relations: data.relations || {},
        })

        // 检查是否是自己
        this.setData({
          isSelf: String(app.globalData.memberInfo?.id) === String(id),
        })

        // 加载兄弟姐妹
        this.loadSiblings(data.fatherId, data.motherId, id)
      } else {
        wx.showToast({ title: res.message, icon: 'none' })
      }
    }).catch((err) => {
      wx.hideLoading()
      console.error('加载失败:', err)
      wx.showToast({ title: '加载失败', icon: 'none' })
    })
  },

  // 加载兄弟姐妹
  loadSiblings(fatherId, motherId, selfId) {
    if (!fatherId && !motherId) return

    const familyId = app.globalData.currentFamilyId
    if (!familyId) return

    const query = { familyId }
    if (fatherId) query.keyword = ''
    // 通过父母查询兄弟姐妹
    memberService.search(query).then((res) => {
      if (res.code === 0) {
        const siblings = res.data.filter((m) => {
          const isSelfMember = String(m.id) === String(selfId)
          const sharesFather = fatherId && String(m.fatherId) === String(fatherId)
          const sharesMother = motherId && String(m.motherId) === String(motherId)
          return !isSelfMember && (sharesFather || sharesMother)
        })
        this.setData({ siblings })
      }
    })
  },

  // 编辑资料
  editProfile() {
    wx.navigateTo({
      url: `/pages/member/edit?id=${this.data.memberId}`,
    })
  },

  // 复制手机号
  copyPhone() {
    wx.setClipboardData({
      data: this.data.member.phone,
      success: () => {
        wx.showToast({ title: '已复制', icon: 'success' })
      },
    })
  },

  // 跳转到其他成员
  goToMember(e) {
    const { id } = e.currentTarget.dataset
    wx.navigateTo({
      url: `/pages/member/detail?id=${id}`,
    })
  },
})
