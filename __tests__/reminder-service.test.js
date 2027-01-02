'use strict';

describe('one-time WeChat consent service', () => {
  let wxMock;
  let requestMock;

  beforeEach(() => {
    jest.resetModules();
    wxMock = { requestSubscribeMessage: jest.fn(), request: jest.fn(), getStorageSync: jest.fn(() => 'test-token') };
    global.wx = wxMock;
    requestMock = jest.fn();
    jest.doMock('../miniprogram/utils/request', () => ({ request: requestMock }));
  });
  afterEach(() => { delete global.wx; jest.dontMock('../miniprogram/utils/request'); });

  function load() { return require('../miniprogram/services/reminder'); }

  test('accept records exactly one grant, never claims delivery success', async () => {
    wxMock.requestSubscribeMessage.mockImplementation(({ success }) => success({ template: 'accept' }));
    requestMock.mockResolvedValue({ code: 0, data: { grantId: 42 } });
    const result = await load().authorizeNode({ templateId: 'template', memberId: 1, offsetDays: 7, clientRequestId: 'request-001', occurrenceDate: '2027-01-15' });
    expect(wxMock.requestSubscribeMessage).toHaveBeenCalledWith(expect.objectContaining({ tmplIds: ['template'] }));
    expect(requestMock).toHaveBeenCalledTimes(1);
    expect(requestMock.mock.calls[0][0].data).toEqual({ memberId: 1, offsetDays: 7, clientRequestId: 'request-001', occurrenceDate: '2027-01-15' });
    expect(result).toMatchObject({ consentStatus: 'subscribed-awaiting-schedule', grantRecorded: true, deliverySucceeded: false });
  });

  test.each([
    ['reject', 'denied'], ['ban', 'pushUnavailable'], ['filter', 'unknown'], [undefined, 'unknown'],
  ])('%s never records a grant and maps to %s', async (rawStatus, status) => {
    wxMock.requestSubscribeMessage.mockImplementation(({ success }) => success({ template: rawStatus }));
    const result = await load().authorizeNode({ templateId: 'template', memberId: 1, offsetDays: 0, clientRequestId: 'request-002' });
    expect(result).toMatchObject({ consentStatus: status, grantRecorded: false });
    expect(requestMock).not.toHaveBeenCalled();
  });

  test('request failure is unknown and does not persist consent', async () => {
    wxMock.requestSubscribeMessage.mockImplementation(({ fail }) => fail({ errMsg: 'requestSubscribeMessage:fail internal' }));
    const result = await load().authorizeNode({ templateId: 'template', memberId: 1, offsetDays: 1, clientRequestId: 'request-003' });
    expect(result.consentStatus).toBe('unknown');
    expect(requestMock).not.toHaveBeenCalled();
  });

  test('missing template does not call authorization and reports templateMissing', async () => {
    const result = await load().authorizeNode({ templateId: '', memberId: 1, offsetDays: 0 });
    expect(result.consentStatus).toBe('templateMissing');
    expect(wxMock.requestSubscribeMessage).not.toHaveBeenCalled();
    expect(requestMock).not.toHaveBeenCalled();
  });

  test('default [7,1,0] has no combined three-grant API; each call uses one template and node', async () => {
    const service = load();
    wxMock.requestSubscribeMessage.mockImplementation(({ success }) => success({ template: 'accept' }));
    requestMock.mockResolvedValue({ code: 0, data: {} });
    for (const offsetDays of [7, 1, 0]) {
      await service.authorizeNode({ templateId: 'template', memberId: 9, offsetDays, clientRequestId: `request-${offsetDays}` });
    }
    expect(wxMock.requestSubscribeMessage).toHaveBeenCalledTimes(3);
    expect(requestMock.mock.calls.map((call) => call[0].data.offsetDays)).toEqual([7, 1, 0]);
    expect(service.nodeLabel('exhausted')).toContain('重新授权');
    expect(service.nodeLabel('unknown')).toContain('不会自动重发');
  });
});
