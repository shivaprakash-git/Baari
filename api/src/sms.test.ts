import { describe, expect, it } from 'vitest';
import { isAllowedOrigin } from './handler.js';
import { buildSnsPublishParams, createSnsSmsSender } from './sms.js';

describe('SNS SMS adapter & LAN CORS guard', () => {
  it('builds Transactional SNS params for valid +91 numbers and rejects invalid ones', () => {
    const params = buildSnsPublishParams({
      to: '+919876543210',
      body: 'Baari: Token 1 at Gate 2.',
    });
    expect(params.PhoneNumber).toBe('+919876543210');
    expect(params.MessageAttributes['AWS.SNS.SMS.SMSType']).toEqual({
      DataType: 'String',
      StringValue: 'Transactional',
    });

    expect(() => buildSnsPublishParams({ to: '9876543210', body: 'bad' })).toThrow();
    expect(() => buildSnsPublishParams({ to: '+14155551234', body: 'bad' })).toThrow();
  });

  it('publishes through injected SNS publisher cleanly', async () => {
    const calls: Array<{ PhoneNumber: string; Message: string }> = [];
    const sender = createSnsSmsSender('ap-south-1', async (params) => {
      calls.push({ PhoneNumber: params.PhoneNumber, Message: params.Message });
      return { MessageId: 'msg-123' };
    });
    await sender.send({ to: '+919876543210', body: 'Test alert' });
    expect(calls).toEqual([{ PhoneNumber: '+919876543210', Message: 'Test alert' }]);
  });

  it('allows private LAN origins only when allowLanCors is true', () => {
    const allowed = ['http://localhost:5173'];
    expect(isAllowedOrigin('http://192.168.1.42:5173', allowed, false)).toBe(false);
    expect(isAllowedOrigin('http://10.0.0.5:5173', allowed, false)).toBe(false);
    expect(isAllowedOrigin('http://172.16.0.10:5173', allowed, false)).toBe(false);

    expect(isAllowedOrigin('http://192.168.1.42:5173', allowed, true)).toBe(true);
    expect(isAllowedOrigin('http://10.0.0.5:5173', allowed, true)).toBe(true);
    expect(isAllowedOrigin('http://172.16.0.10:5173', allowed, true)).toBe(true);
    expect(isAllowedOrigin('https://evil.example.com', allowed, true)).toBe(false);
    expect(isAllowedOrigin('https://main.abc123.amplifyapp.com', allowed, false)).toBe(true);
  });
});
