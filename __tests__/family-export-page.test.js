/** Mini-program export state flow: only mocked wx APIs, not real-device evidence. */
const service = require('../miniprogram/services/family');

jest.mock('../miniprogram/services/family', () => ({
  getFamilies: jest.fn(), createExport: jest.fn(), getExport: jest.fn(),
  getExportDownloadUrl: jest.fn(), revokeExport: jest.fn(),
}));

let page;
let wxMock;
let modalHandler;
let openDocumentHandler;
let shareHandler;
let downloadHandler;

function loadPage(currentFamilyId = 7) {
  const calls = [];
  let globalFamilyId = currentFamilyId;
  const app = { globalData: { currentFamilyId: globalFamilyId } };
  global.getApp = () => app;
  page = null;
  global.getCurrentPages = () => [page];
  global.wx = wxMock;
  global.Page = definition => { page = definition; };
  jest.isolateModules(() => require('../miniprogram/pages/family/export'));
  page.data = JSON.parse(JSON.stringify(page.data));
  page.setData = jest.fn(update => {
    for (const [key, value] of Object.entries(update)) {
      calls.push([key, value]);
      page.data[key] = value;
    }
  });
  page.downloadUrl = '';
  page.tempFilePath = '';
  page.taskId = '';
  page.pollTimer = null;
  const loaded = page.onLoad();
  return {
    calls,
    loaded,
    selectFamilyOnSelector(id) {
      globalFamilyId = id;
      app.globalData.currentFamilyId = id;
      // The selector returns to this retained page; its framework calls onShow.
      return page.onShow();
    },
  };
}

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  modalHandler = options => { if (options.success) options.success({ confirm: true }); };
  openDocumentHandler = options => options.success({});
  shareHandler = options => options.success({});
  downloadHandler = options => options.success({ statusCode: 200, tempFilePath: '/tmp/fiction.xlsx' });
  wxMock = {
    canIUse: jest.fn(() => true),
    getStorageSync: jest.fn(() => 'fictional-session-token'),
    showToast: jest.fn(), showModal: jest.fn(options => modalHandler(options)),
    showShareMenu: jest.fn(), navigateTo: jest.fn(),
    downloadFile: jest.fn(options => downloadHandler(options)),
    openDocument: jest.fn(options => openDocumentHandler(options)),
    shareFileMessage: jest.fn(options => shareHandler(options)),
  };
  service.getFamilies.mockResolvedValue({ code: 0, data: [{ id: 7, name: '虚构家族' }] });
  service.createExport.mockResolvedValue({ code: 0, data: { id: 'fiction-task' } });
  service.getExport.mockResolvedValue({ code: 0, data: {
    status: 'ready', fileName: '虚构家族.xlsx', expiresAt: '2027-01-02T00:15:00Z',
    downloadUrl: null,
  } });
  service.getExportDownloadUrl.mockResolvedValue({ code: 0, data: {
    downloadUrl: '/api/exports/fiction-task/download?token=opaque-fiction-token',
  } });
});

afterEach(() => {
  if (page) page.stopPolling();
  jest.useRealTimers();
});

describe('导出页面状态与隐私', () => {
  test('当前家族与 Excel/PDF 选择，成功后才显示文件状态', async () => {
    loadPage();
    await page.loadFamilies();
    expect(page.data.currentFamilyId).toBe(7);
    expect(page.data.familyName).toBe('虚构家族');
    page.selectFormat({ currentTarget: { dataset: { format: 'pdf' } } });
    expect(page.data.format).toBe('pdf');
    await page.startExport();
    expect(service.createExport).toHaveBeenCalledWith({ familyId: 7, format: 'pdf', includeContacts: false });
    await page.pollTask();
    expect(page.data.status).toBe('ready');
    expect(page.data.statusText).toContain('已生成');
    expect(page.data.fileName).toContain('.xlsx');
    expect(page.downloadUrl).toContain('opaque-fiction-token');
    expect(Object.prototype.hasOwnProperty.call(page.data, 'downloadUrl')).toBe(false);
    expect(wxMock.showModal).not.toHaveBeenCalled();
  });

  test('联系方式必须二次确认，取消不会发起导出', async () => {
    loadPage();
    await page.loadFamilies();
    page.toggleContacts({ detail: { value: true } });
    modalHandler = options => options.success({ confirm: false });
    await page.startExport();
    expect(service.createExport).not.toHaveBeenCalled();
    expect(wxMock.showModal.mock.calls[0][0].content).toContain('手机号');
    modalHandler = options => { if (options.success) options.success({ confirm: true }); };
    await page.startExport();
    expect(service.createExport).toHaveBeenCalledWith(expect.objectContaining({ includeContacts: true }));
  });

  test('失败和重试均使用真实服务返回，不伪造成功', async () => {
    loadPage();
    await page.loadFamilies();
    service.createExport.mockRejectedValueOnce(new Error('生成失败'));
    await page.startExport();
    expect(page.data.status).toBe('failed');
    await page.retryExport();
    expect(service.createExport).toHaveBeenCalledTimes(2);
  });

  test('选择器返回保留页后 onShow 刷新家族、清除旧结果且只生成新家族', async () => {
    const lifecycle = loadPage(7);
    await lifecycle.loaded;
    service.getFamilies.mockResolvedValue({ code: 0, data: [
      { id: 7, name: '虚构家族A' }, { id: 8, name: '虚构家族B' },
    ] });
    await lifecycle.selectFamilyOnSelector(8);
    expect(page.data.currentFamilyId).toBe(8);
    expect(page.data.familyName).toBe('虚构家族B');
    expect(page.data.status).toBe('idle');
    expect(page.downloadUrl).toBe('');
    await page.startExport();
    expect(service.createExport).toHaveBeenCalledWith({ familyId: 8, format: 'xlsx', includeContacts: false });
  });

  test('生成前再次确认当前家族，防止确认弹窗期间切换旧家族', async () => {
    const lifecycle = loadPage(7);
    await lifecycle.loaded;
    page.setData({ includeContacts: true });
    service.getFamilies.mockResolvedValue({ code: 0, data: [
      { id: 7, name: '虚构家族A' }, { id: 8, name: '虚构家族B' },
    ] });
    await lifecycle.selectFamilyOnSelector(8);
    modalHandler = options => {
      // A retained selector can change global state while this modal is open.
      global.getApp().globalData.currentFamilyId = 7;
      options.success({ confirm: true });
    };
    await page.startExport();
    expect(page.data.currentFamilyId).toBe(7);
    expect(page.data.status).not.toBe('generating');
    expect(service.createExport).not.toHaveBeenCalled();
  });

  test('生成中不可更改格式或联系方式', async () => {
    loadPage();
    page.setData({ status: 'generating', format: 'xlsx', includeContacts: false });
    page.selectFormat({ currentTarget: { dataset: { format: 'pdf' } } });
    page.toggleContacts({ detail: { value: true } });
    expect(page.data.format).toBe('xlsx');
    expect(page.data.includeContacts).toBe(false);
    expect(page.data.status).toBe('generating');
  });
});

describe('微信文件交互边界（ mocked wx ）', () => {
  test('下载附带会话 Bearer 和单用途下载 URL，再打开文档', async () => {
    loadPage();
    page.setData({ status: 'ready', format: 'xlsx', fileName: '虚构.xlsx' });
    page.downloadUrl = '/api/exports/fiction-task/download?token=opaque-fiction-token';
    await page.openExport();
    expect(wxMock.downloadFile.mock.calls[0][0]).toMatchObject({
      url: 'http://127.0.0.1:3000/api/exports/fiction-task/download?token=opaque-fiction-token',
      header: { Authorization: 'Bearer fictional-session-token' },
    });
    expect(wxMock.openDocument.mock.calls[0][0]).toMatchObject({
      filePath: '/tmp/fiction.xlsx', fileType: 'xlsx', showMenu: true,
    });
    expect(page.data.statusText).toContain('右上角菜单');
  });

  test('调用已核实存在的 wx.shareFileMessage，不把取消当作已转发', async () => {
    loadPage();
    page.setData({ status: 'ready', format: 'xlsx', fileName: '虚构.xlsx' });
    page.downloadUrl = '/api/exports/fiction-task/download?token=opaque-fiction-token';
    await page.shareExport();
    expect(wxMock.shareFileMessage.mock.calls[0][0]).toMatchObject({
      filePath: '/tmp/fiction.xlsx', fileName: '虚构.xlsx',
    });
    shareHandler = options => options.fail({ errMsg: 'shareFileMessage:fail cancel' });
    await page.shareExport();
    expect(page.data.statusText).toContain('未能转发');
    expect(page.data.statusText).not.toContain('已调起');
  });

  test('不支持 shareFileMessage 时展示升级与打开文件指引', async () => {
    loadPage();
    page.setData({ canShareFile: false });
    await page.shareExport();
    expect(wxMock.shareFileMessage).not.toHaveBeenCalled();
    expect(wxMock.showModal.mock.calls[0][0].content).toContain('升级微信');
  });

  test('打开失败不会报告成功，过期可重试', async () => {
    loadPage();
    page.setData({ status: 'ready', format: 'pdf' });
    page.downloadUrl = '/api/exports/fiction-task/download?token=opaque-fiction-token';
    openDocumentHandler = options => options.fail({ errMsg: 'openDocument:fail unsupported' });
    await page.openExport();
    expect(page.data.statusText).toContain('未能打开');
    loadPage();
    page.setData({ status: 'ready', format: 'pdf' });
    page.downloadUrl = '/api/exports/fiction-task/download?token=opaque-fiction-token';
    downloadHandler = options => options.success({ statusCode: 410, tempFilePath: '' });
    await page.openExport();
    expect(page.data.status).toBe('failed');
  });
});
