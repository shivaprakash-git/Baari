export interface SmsMessage {
  to: string;
  body: string;
}

export interface SmsSender {
  send(message: SmsMessage): Promise<void>;
}

export interface SnsPublishParams {
  PhoneNumber: string;
  Message: string;
  MessageAttributes: {
    'AWS.SNS.SMS.SMSType': {
      DataType: 'String';
      StringValue: 'Transactional';
    };
  };
}

export type SnsPublishFn = (params: SnsPublishParams) => Promise<{ MessageId?: string }>;

/**
 * Console SMS adapter used when SMS_ENABLED=false or during local dev/tests.
 * Logs only metadata (never raw phone numbers or message contents with PII).
 */
export function createConsoleSmsSender(): SmsSender {
  return {
    async send(message) {
      console.log(
        JSON.stringify({
          level: 'info',
          event: 'sms_console',
          toLast4: message.to.slice(-4),
          bodyLen: message.body.length,
        })
      );
    },
  };
}

/**
 * Build the exact AWS SNS PublishCommand payload for Transactional SMS to Indian (+91) numbers.
 */
export function buildSnsPublishParams(message: SmsMessage): SnsPublishParams {
  if (!/^\+91[6-9]\d{9}$/.test(message.to)) {
    throw new Error('SMS destination must be a normalized +91 Indian mobile number.');
  }
  return {
    PhoneNumber: message.to,
    Message: message.body,
    MessageAttributes: {
      'AWS.SNS.SMS.SMSType': {
        DataType: 'String',
        StringValue: 'Transactional',
      },
    },
  };
}

interface DynamicSnsModule {
  SNSClient: new (cfg: { region: string }) => {
    send(cmd: unknown): Promise<{ MessageId?: string }>;
  };
  PublishCommand: new (params: SnsPublishParams) => unknown;
}

/**
 * Production AWS SNS SMS adapter.
 * Uses Transactional SMS type, requires normalized +91 numbers, logs metadata only (no PII),
 * and allows injecting a mock publisher for unit tests without touching AWS.
 */
export function createSnsSmsSender(region: string, injectedPublish?: SnsPublishFn): SmsSender {
  let cachedPublish: SnsPublishFn | null = injectedPublish ?? null;

  async function ensurePublish(): Promise<SnsPublishFn> {
    if (cachedPublish) return cachedPublish;
    const modName = '@aws-sdk/client-sns';
    const mod = (await import(modName)) as DynamicSnsModule;
    const client = new mod.SNSClient({ region });
    cachedPublish = async (params) => client.send(new mod.PublishCommand(params));
    return cachedPublish;
  }

  return {
    async send(message) {
      const params = buildSnsPublishParams(message);
      const publish = await ensurePublish();
      const result = await publish(params);
      console.log(
        JSON.stringify({
          level: 'info',
          event: 'sms_sns_sent',
          region,
          toLast4: message.to.slice(-4),
          bodyLen: message.body.length,
          messageId: result.MessageId ?? null,
        })
      );
    },
  };
}

export function createSmsSenderFromEnv(): SmsSender {
  if (process.env.SMS_ENABLED === 'true') {
    return createSnsSmsSender(process.env.AWS_REGION || 'ap-south-1');
  }
  return createConsoleSmsSender();
}
