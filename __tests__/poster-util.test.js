const {
  POSTER_WIDTH, POSTER_HEIGHT, qrLayout, fitText, wrapText, drawPoster,
} = require('../miniprogram/utils/poster-util');

function fakeContext() {
  const calls = [];
  return {
    calls,
    measureText: text => ({ width: Array.from(text).reduce((width, char) => width + (char.charCodeAt(0) > 255 ? 28 : 14), 0) }),
    fillText: (...args) => calls.push(['fillText', ...args]),
    drawImage: (...args) => calls.push(['drawImage', ...args]),
    fillRect: (...args) => calls.push(['fillRect', ...args]),
    strokeRect: (...args) => calls.push(['strokeRect', ...args]),
    beginPath() {}, moveTo() {}, lineTo() {}, arcTo() {}, closePath() {}, arc() {}, fill() {},
  };
}

describe('邀请海报 Canvas 布局', () => {
  test('二维码为等边方形，四边都有至少 24px 留白，不按宽高拉伸', () => {
    const qr = qrLayout();
    expect(qr.imageSize).toBeGreaterThan(0);
    expect(qr.size).toBe(qr.imageSize + qr.quietZone * 2);
    expect(qr.imageX - qr.x).toBe(24);
    expect(qr.imageY - qr.y).toBe(24);
    expect(qr.x + qr.size - (qr.imageX + qr.imageSize)).toBe(24);
    expect(qr.y + qr.size - (qr.imageY + qr.imageSize)).toBe(24);
    const ctx = fakeContext();
    drawPoster(ctx, { familyName: '测试家族', expiresAt: 1799452800 }, {});
    expect(ctx.calls.find(call => call[0] === 'drawImage').slice(2)).toEqual([
      qr.imageX, qr.imageY, qr.imageSize, qr.imageSize,
    ]);
  });

  test('超长家族名省略，邀请文案最多两行且不越过最大宽度', () => {
    const ctx = fakeContext();
    const familyName = '一个名称非常非常非常长的家族需要省略而不超出海报边界'.repeat(4);
    const fitted = fitText(ctx, familyName, 500);
    expect(ctx.measureText(fitted).width).toBeLessThanOrEqual(500);
    expect(fitted.endsWith('…')).toBe(true);
    const lines = wrapText(ctx, '家是最温暖的归处邀请您加入我们的家族'.repeat(8), 450, 2);
    expect(lines).toHaveLength(2);
    for (const line of lines) expect(ctx.measureText(line).width).toBeLessThanOrEqual(450);
  });

  test('海报只绘制白名单文本与默认家字徽标，不绘制名册、生日、电话和统计', () => {
    const ctx = fakeContext();
    drawPoster(ctx, {
      familyName: '张氏家族', invitationText: '邀请您加入家族', entryInstructions: '微信扫码查看邀请',
      expiresAt: 1799452800,
      // 即使上游错误地多传隐私字段，renderer 也不读取或绘制。
      phone: '13800000000', wechatId: 'private-wechat', birthDate: '1950-01-01', members: ['隐私成员'],
    }, {});
    const rendered = ctx.calls.filter(call => call[0] === 'fillText').map(call => call[1]).join('\n');
    expect(rendered).toContain('张氏家族');
    expect(rendered).toContain('家');
    for (const forbidden of ['13800000000', 'private-wechat', '1950-01-01', '隐私成员']) {
      expect(rendered).not.toContain(forbidden);
    }
    expect(POSTER_WIDTH).toBe(600);
    expect(POSTER_HEIGHT).toBe(920);
  });
});
