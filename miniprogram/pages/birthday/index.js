'use strict';

const app = getApp();
const reminder = require('../../services/reminder');

Page({
  data: {
    familyId: null,
    members: [],
    loading: false,
    error: '',
    templateConfigured: false,
    pushEnabled: false,
    appConfigured: false,
  },

  onLoad(options) {
    const familyId = options.familyId || app.globalData.currentFamilyId;
    this.setData({ familyId });
    this.load();
  },

  onShow() {
    const familyId = app.globalData.currentFamilyId;
    if (this.data.familyId && familyId && familyId !== this.data.familyId) {
      this.setData({ familyId });
      this.load();
    }
  },

  async load() {
    if (!this.data.familyId || this.data.loading) return;
    this.setData({ loading: true, error: '' });
    try {
      const [listResponse, flags] = await Promise.all([
        reminder.list(this.data.familyId), reminder.capability(),
      ]);
      const members = (listResponse.data.members || []).map((member) => ({
        ...member,
        configuredOffsets: member.configuredOffsets.length ? member.configuredOffsets : [7, 1, 0],
        countdownText: member.countdownDays === 0 ? '今天' : `${member.countdownDays}天后`,
        nodes: member.nodes.map((node) => ({
          ...node,
          title: node.offset === 0 ? '生日当天' : `生日前${node.offset}天`,
          statusText: reminder.nodeLabel(node.latestDeliveryStatus === 'off' ? node.consentStatus : node.latestDeliveryStatus),
          requestPending: false,
          consentOccurrenceDate: member.occurrenceDate,
        })),
      }));
      this.setData({ members, ...flags.data, loading: false });
    } catch (error) {
      this.setData({ loading: false, error: error.statusCode === 403 ? '无权访问该家族生日信息' : '生日列表加载失败' });
    }
  },

  async toggleGlobal() {
    const enabled = !this.data.members.some((member) => member.enabled);
    try {
      await reminder.saveSettings(this.data.familyId, enabled, [7, 1, 0]);
      await this.reload();
    } catch (_) {
      wx.showToast({ title: '设置保存失败', icon: 'none' });
    }
  },

  async toggleMember(event) {
    const { id, enabled } = event.currentTarget.dataset;
    const member = this.data.members.find((item) => String(item.memberId) === String(id));
    try {
      await reminder.saveMemberSettings(id, !enabled, member.configuredOffsets || [7, 1, 0]);
      await this.reload();
    } catch (_) {
      wx.showToast({ title: '成员设置保存失败', icon: 'none' });
    }
  },

  async toggleNode(event) {
    const { id, offset } = event.currentTarget.dataset;
    const member = this.data.members.find((item) => String(item.memberId) === String(id));
    if (!member) return;
    const offsets = member.effectiveOffsets.includes(offset)
      ? member.effectiveOffsets.filter((item) => item !== offset)
      : [...member.effectiveOffsets, offset];
    try {
      await reminder.saveMemberSettings(id, true, offsets);
      await this.reload();
    } catch (_) {
      wx.showToast({ title: '节点设置保存失败', icon: 'none' });
    }
  },

  async authorize(event) {
    const { memberId, offset, occurrenceDate } = event.currentTarget.dataset;
    if (this.data.authorizing) return;
    this.setData({ authorizing: `${memberId}:${offset}` });
    try {
      const result = await reminder.authorizeNode({
        templateId: this.data.templateConfigured ? require('../../config').birthdayTemplateId : '',
        memberId: Number(memberId), offsetDays: Number(offset), occurrenceDate,
      });
      wx.showToast({ title: result.grantRecorded ? '授权已记录，等待调度' : reminder.nodeLabel(result.consentStatus), icon: 'none', duration: 2500 });
      await this.reload();
    } catch (error) {
      wx.showToast({ title: error.message || '授权记录失败，请重试', icon: 'none' });
    } finally {
      this.setData({ authorizing: '' });
    }
  },

  async reload() {
    this.setData({ loading: false });
    await this.load();
  },

  openMember(event) {
    const { id } = event.currentTarget.dataset;
    wx.navigateTo({ url: `/pages/member/detail?id=${id}&familyId=${encodeURIComponent(this.data.familyId)}` });
  },
});
