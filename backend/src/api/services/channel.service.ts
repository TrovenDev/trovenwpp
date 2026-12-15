import { InstanceDto } from '@api/dto/instance.dto';
import { ProxyDto } from '@api/dto/proxy.dto';
import { SettingsDto } from '@api/dto/settings.dto';
import { ChatwootDto } from '@api/integrations/chatbot/chatwoot/dto/chatwoot.dto';
import { ChatwootService } from '@api/integrations/chatbot/chatwoot/services/chatwoot.service';
import { DifyService } from '@api/integrations/chatbot/dify/services/dify.service';
import { OpenaiService } from '@api/integrations/chatbot/openai/services/openai.service';
import { TypebotService } from '@api/integrations/chatbot/typebot/services/typebot.service';
import { SearchMessagesDto } from '@api/dto/chat.dto';
import { PrismaRepository, Query } from '@api/repository/repository.service';
import { eventManager, waMonitor } from '@api/server.module';
import { Events, wa } from '@api/types/wa.types';
import { Auth, Chatwoot, ConfigService, Database, HttpServer, Proxy } from '@config/env.config';
import { Logger } from '@config/logger.config';
import { NotFoundException } from '@exceptions';
import { Contact, Message, Prisma } from '@prisma/client';
import { createJid } from '@utils/createJid';
import { WASocket } from 'baileys';
import { isArray } from 'class-validator';
import EventEmitter2 from 'eventemitter2';
import { v4 } from 'uuid';

import { CacheService } from './cache.service';

export class ChannelStartupService {
  constructor(
    public readonly configService: ConfigService,
    public readonly eventEmitter: EventEmitter2,
    public readonly prismaRepository: PrismaRepository,
    public readonly chatwootCache: CacheService,
  ) {}

  public readonly logger = new Logger('ChannelStartupService');

  public client: WASocket;
  public readonly instance: wa.Instance = {};
  public readonly localChatwoot: wa.LocalChatwoot = {};
  public readonly localProxy: wa.LocalProxy = {};
  public readonly localSettings: wa.LocalSettings = {};
  public readonly localWebhook: wa.LocalWebHook = {};

  public chatwootService = new ChatwootService(
    waMonitor,
    this.configService,
    this.prismaRepository,
    this.chatwootCache,
  );

  public openaiService = new OpenaiService(waMonitor, this.prismaRepository, this.configService);

  public typebotService = new TypebotService(waMonitor, this.configService, this.prismaRepository, this.openaiService);

  public difyService = new DifyService(waMonitor, this.prismaRepository, this.configService, this.openaiService);

  public setInstance(instance: InstanceDto) {
    this.logger.setInstance(instance.instanceName);

    this.instance.name = instance.instanceName;
    this.instance.id = instance.instanceId;
    this.instance.integration = instance.integration;
    this.instance.number = instance.number;
    this.instance.token = instance.token;
    this.instance.businessId = instance.businessId;
    this.instance.ownerJid = instance.ownerJid;

    if (this.configService.get<Chatwoot>('CHATWOOT').ENABLED && this.localChatwoot?.enabled) {
      this.chatwootService.eventWhatsapp(
        Events.STATUS_INSTANCE,
        { instanceName: this.instance.name },
        {
          instance: this.instance.name,
          status: 'created',
        },
      );
    }
  }

  public set instanceName(name: string) {
    this.logger.setInstance(name);

    if (!name) {
      this.instance.name = v4();
      return;
    }
    this.instance.name = name;
  }

  public get instanceName() {
    return this.instance.name;
  }

  public set instanceId(id: string) {
    if (!id) {
      this.instance.id = v4();
      return;
    }
    this.instance.id = id;
  }

  public get instanceId() {
    return this.instance.id;
  }

  public set integration(integration: string) {
    this.instance.integration = integration;
  }

  public get integration() {
    return this.instance.integration;
  }

  public set number(number: string) {
    this.instance.number = number;
  }

  public get number() {
    return this.instance.number;
  }

  public set token(token: string) {
    this.instance.token = token;
  }

  public get token() {
    return this.instance.token;
  }

  public get wuid() {
    return this.instance.wuid;
  }

  public async loadWebhook() {
    const data = await this.prismaRepository.webhook.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    this.localWebhook.enabled = data?.enabled;
    this.localWebhook.webhookBase64 = data?.webhookBase64;
  }

  public async loadSettings() {
    const data = await this.prismaRepository.setting.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    this.localSettings.rejectCall = data?.rejectCall;
    this.localSettings.msgCall = data?.msgCall;
    this.localSettings.groupsIgnore = data?.groupsIgnore;
    this.localSettings.alwaysOnline = data?.alwaysOnline;
    this.localSettings.readMessages = data?.readMessages;
    this.localSettings.readStatus = data?.readStatus;
    this.localSettings.syncFullHistory = data?.syncFullHistory;
    this.localSettings.wavoipToken = data?.wavoipToken;
  }

  public async setSettings(data: SettingsDto) {
    await this.prismaRepository.setting.upsert({
      where: {
        instanceId: this.instanceId,
      },
      update: {
        rejectCall: data.rejectCall,
        msgCall: data.msgCall,
        groupsIgnore: data.groupsIgnore,
        alwaysOnline: data.alwaysOnline,
        readMessages: data.readMessages,
        readStatus: data.readStatus,
        syncFullHistory: data.syncFullHistory,
        wavoipToken: data.wavoipToken,
      },
      create: {
        rejectCall: data.rejectCall,
        msgCall: data.msgCall,
        groupsIgnore: data.groupsIgnore,
        alwaysOnline: data.alwaysOnline,
        readMessages: data.readMessages,
        readStatus: data.readStatus,
        syncFullHistory: data.syncFullHistory,
        wavoipToken: data.wavoipToken,
        instanceId: this.instanceId,
      },
    });

    this.localSettings.rejectCall = data?.rejectCall;
    this.localSettings.msgCall = data?.msgCall;
    this.localSettings.groupsIgnore = data?.groupsIgnore;
    this.localSettings.alwaysOnline = data?.alwaysOnline;
    this.localSettings.readMessages = data?.readMessages;
    this.localSettings.readStatus = data?.readStatus;
    this.localSettings.syncFullHistory = data?.syncFullHistory;
    this.localSettings.wavoipToken = data?.wavoipToken;

    if (this.localSettings.wavoipToken && this.localSettings.wavoipToken.length > 0) {
      this.client.ws.close();
      this.client.ws.connect();
    }
  }

  public async findSettings() {
    const data = await this.prismaRepository.setting.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    if (!data) {
      return null;
    }

    return {
      rejectCall: data.rejectCall,
      msgCall: data.msgCall,
      groupsIgnore: data.groupsIgnore,
      alwaysOnline: data.alwaysOnline,
      readMessages: data.readMessages,
      readStatus: data.readStatus,
      syncFullHistory: data.syncFullHistory,
      wavoipToken: data.wavoipToken,
    };
  }

  public async loadChatwoot() {
    if (!this.configService.get<Chatwoot>('CHATWOOT').ENABLED) {
      return;
    }

    const data = await this.prismaRepository.chatwoot.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    this.localChatwoot.enabled = data?.enabled;
    this.localChatwoot.accountId = data?.accountId;
    this.localChatwoot.token = data?.token;
    this.localChatwoot.url = data?.url;
    this.localChatwoot.nameInbox = data?.nameInbox;
    this.localChatwoot.signMsg = data?.signMsg;
    this.localChatwoot.signDelimiter = data?.signDelimiter;
    this.localChatwoot.number = data?.number;
    this.localChatwoot.reopenConversation = data?.reopenConversation;
    this.localChatwoot.conversationPending = data?.conversationPending;
    this.localChatwoot.mergeBrazilContacts = data?.mergeBrazilContacts;
    this.localChatwoot.importContacts = data?.importContacts;
    this.localChatwoot.importMessages = data?.importMessages;
    this.localChatwoot.daysLimitImportMessages = data?.daysLimitImportMessages;
  }

  public async setChatwoot(data: ChatwootDto) {
    if (!this.configService.get<Chatwoot>('CHATWOOT').ENABLED) {
      return;
    }

    const chatwoot = await this.prismaRepository.chatwoot.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    if (chatwoot) {
      await this.prismaRepository.chatwoot.update({
        where: {
          instanceId: this.instanceId,
        },
        data: {
          enabled: data?.enabled,
          accountId: data.accountId,
          token: data.token,
          url: data.url,
          nameInbox: data.nameInbox,
          signMsg: data.signMsg,
          signDelimiter: data.signMsg ? data.signDelimiter : null,
          number: data.number,
          reopenConversation: data.reopenConversation,
          conversationPending: data.conversationPending,
          mergeBrazilContacts: data.mergeBrazilContacts,
          importContacts: data.importContacts,
          importMessages: data.importMessages,
          daysLimitImportMessages: data.daysLimitImportMessages,
          organization: data.organization,
          logo: data.logo,
          ignoreJids: data.ignoreJids,
        },
      });

      Object.assign(this.localChatwoot, { ...data, signDelimiter: data.signMsg ? data.signDelimiter : null });

      this.clearCacheChatwoot();
      return;
    }

    await this.prismaRepository.chatwoot.create({
      data: {
        enabled: data?.enabled,
        accountId: data.accountId,
        token: data.token,
        url: data.url,
        nameInbox: data.nameInbox,
        signMsg: data.signMsg,
        number: data.number,
        reopenConversation: data.reopenConversation,
        conversationPending: data.conversationPending,
        mergeBrazilContacts: data.mergeBrazilContacts,
        importContacts: data.importContacts,
        importMessages: data.importMessages,
        daysLimitImportMessages: data.daysLimitImportMessages,
        organization: data.organization,
        logo: data.logo,
        ignoreJids: data.ignoreJids,
        instanceId: this.instanceId,
      },
    });

    Object.assign(this.localChatwoot, { ...data, signDelimiter: data.signMsg ? data.signDelimiter : null });

    this.clearCacheChatwoot();
  }

  public async findChatwoot(): Promise<ChatwootDto | null> {
    if (!this.configService.get<Chatwoot>('CHATWOOT').ENABLED) {
      return null;
    }

    const data = await this.prismaRepository.chatwoot.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    if (!data) {
      return null;
    }

    const ignoreJidsArray = Array.isArray(data.ignoreJids) ? data.ignoreJids.map((event) => String(event)) : [];

    return {
      enabled: data?.enabled,
      accountId: data.accountId,
      token: data.token,
      url: data.url,
      nameInbox: data.nameInbox,
      signMsg: data.signMsg,
      signDelimiter: data.signDelimiter || null,
      reopenConversation: data.reopenConversation,
      conversationPending: data.conversationPending,
      mergeBrazilContacts: data.mergeBrazilContacts,
      importContacts: data.importContacts,
      importMessages: data.importMessages,
      daysLimitImportMessages: data.daysLimitImportMessages,
      organization: data.organization,
      logo: data.logo,
      ignoreJids: ignoreJidsArray,
    };
  }

  public clearCacheChatwoot() {
    if (this.localChatwoot?.enabled) {
      this.chatwootService.getCache()?.deleteAll(this.instanceName);
    }
  }

  public async loadProxy() {
    this.localProxy.enabled = false;

    const proxyConfig = this.configService.get<Proxy>('PROXY');
    if (proxyConfig.HOST) {
      this.localProxy.enabled = true;
      this.localProxy.host = proxyConfig.HOST;
      this.localProxy.port = proxyConfig.PORT || '80';
      this.localProxy.protocol = proxyConfig.PROTOCOL || 'http';
      this.localProxy.username = proxyConfig.USERNAME;
      this.localProxy.password = proxyConfig.PASSWORD;
    }

    const data = await this.prismaRepository.proxy.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    if (data?.enabled) {
      this.localProxy.enabled = true;
      this.localProxy.host = data?.host;
      this.localProxy.port = data?.port;
      this.localProxy.protocol = data?.protocol;
      this.localProxy.username = data?.username;
      this.localProxy.password = data?.password;
    }
  }

  public async setProxy(data: ProxyDto) {
    await this.prismaRepository.proxy.upsert({
      where: {
        instanceId: this.instanceId,
      },
      update: {
        enabled: data?.enabled,
        host: data.host,
        port: data.port,
        protocol: data.protocol,
        username: data.username,
        password: data.password,
      },
      create: {
        enabled: data?.enabled,
        host: data.host,
        port: data.port,
        protocol: data.protocol,
        username: data.username,
        password: data.password,
        instanceId: this.instanceId,
      },
    });

    Object.assign(this.localProxy, data);
  }

  public async findProxy() {
    const data = await this.prismaRepository.proxy.findUnique({
      where: {
        instanceId: this.instanceId,
      },
    });

    if (!data) {
      throw new NotFoundException('Proxy not found');
    }

    return data;
  }

  public async sendDataWebhook<T extends object = any>(
    event: Events,
    data: T,
    local = true,
    integration?: string[],
    extra?: Record<string, any>,
  ) {
    const serverUrl = this.configService.get<HttpServer>('SERVER').URL;
    const tzoffset = new Date().getTimezoneOffset() * 60000; //offset in milliseconds
    const localISOTime = new Date(Date.now() - tzoffset).toISOString();
    const now = localISOTime;

    const expose = this.configService.get<Auth>('AUTHENTICATION').EXPOSE_IN_FETCH_INSTANCES;

    const instanceApikey = this.token || 'Apikey not found';

    await eventManager.emit({
      instanceName: this.instance.name,
      origin: ChannelStartupService.name,
      event,
      data,
      serverUrl,
      dateTime: now,
      sender: this.wuid,
      apiKey: expose && instanceApikey ? instanceApikey : null,
      local,
      integration,
      extra,
    });
  }

  // Check if the number is MX or AR
  public formatMXOrARNumber(jid: string): string {
    const countryCode = jid.substring(0, 2);

    if (Number(countryCode) === 52 || Number(countryCode) === 54) {
      if (jid.length === 13) {
        const number = countryCode + jid.substring(3);
        return number;
      }

      return jid;
    }
    return jid;
  }

  // Check if the number is br
  public formatBRNumber(jid: string) {
    const regexp = new RegExp(/^(\d{2})(\d{2})\d{1}(\d{8})$/);
    if (regexp.test(jid)) {
      const match = regexp.exec(jid);
      if (match && match[1] === '55') {
        const joker = Number.parseInt(match[3][0]);
        const ddd = Number.parseInt(match[2]);
        if (joker < 7 || ddd < 31) {
          return match[0];
        }
        return match[1] + match[2] + match[3];
      }
      return jid;
    } else {
      return jid;
    }
  }

  public async fetchContacts(query: Query<Contact>) {
    const where: any = {
      instanceId: this.instanceId,
    };

    if (query?.where?.remoteJid) {
      const remoteJid = query.where.remoteJid.includes('@') ? query.where.remoteJid : createJid(query.where.remoteJid);
      where['remoteJid'] = remoteJid;
    }

    if (query?.where?.id) {
      where['id'] = query.where.id;
    }

    if (query?.where?.pushName) {
      where['pushName'] = query.where.pushName;
    }

    const contactFindManyArgs: Prisma.ContactFindManyArgs = {
      where,
    };

    if (query.offset) contactFindManyArgs.take = query.offset;
    if (query.page) {
      const validPage = Math.max(query.page as number, 1);
      contactFindManyArgs.skip = query.offset * (validPage - 1);
    }

    const contacts = await this.prismaRepository.contact.findMany(contactFindManyArgs);

    return contacts.map((contact) => {
      const remoteJid = contact.remoteJid;
      const isGroup = remoteJid.endsWith('@g.us');
      const isSaved = !!contact.pushName || !!contact.profilePicUrl;
      const type = isGroup ? 'group' : isSaved ? 'contact' : 'group_member';
      return {
        ...contact,
        isGroup,
        isSaved,
        type,
      };
    });
  }

  public cleanMessageData(message: any) {
    if (!message) return message;
    const cleanedMessage = { ...message };

    if (cleanedMessage.message) {
      const { mediaUrl } = cleanedMessage.message;
      delete cleanedMessage.message.base64;

      // Limpa imageMessage
      if (cleanedMessage.message.imageMessage) {
        cleanedMessage.message.imageMessage = {
          caption: cleanedMessage.message.imageMessage.caption,
        };
      }

      // Limpa videoMessage
      if (cleanedMessage.message.videoMessage) {
        cleanedMessage.message.videoMessage = {
          caption: cleanedMessage.message.videoMessage.caption,
        };
      }

      // Limpa audioMessage
      if (cleanedMessage.message.audioMessage) {
        cleanedMessage.message.audioMessage = {
          seconds: cleanedMessage.message.audioMessage.seconds,
        };
      }

      // Limpa stickerMessage
      if (cleanedMessage.message.stickerMessage) {
        cleanedMessage.message.stickerMessage = {};
      }

      // Limpa documentMessage
      if (cleanedMessage.message.documentMessage) {
        cleanedMessage.message.documentMessage = {
          caption: cleanedMessage.message.documentMessage.caption,
          name: cleanedMessage.message.documentMessage.name,
        };
      }

      // Limpa documentWithCaptionMessage
      if (cleanedMessage.message.documentWithCaptionMessage) {
        cleanedMessage.message.documentWithCaptionMessage = {
          caption: cleanedMessage.message.documentWithCaptionMessage.caption,
          name: cleanedMessage.message.documentWithCaptionMessage.name,
        };
      }

      if (mediaUrl) cleanedMessage.message.mediaUrl = mediaUrl;
    }

    return cleanedMessage;
  }

  public async fetchMessages(query: Query<Message>) {
    const keyFilters = query?.where?.key as {
      id?: string;
      fromMe?: boolean;
      remoteJid?: string;
      participants?: string;
    };

    const timestampFilter = {};
    if (query?.where?.messageTimestamp) {
      if (query.where.messageTimestamp['gte'] && query.where.messageTimestamp['lte']) {
        timestampFilter['messageTimestamp'] = {
          gte: Math.floor(new Date(query.where.messageTimestamp['gte']).getTime() / 1000),
          lte: Math.floor(new Date(query.where.messageTimestamp['lte']).getTime() / 1000),
        };
      }
    }

    const count = await this.prismaRepository.message.count({
      where: {
        instanceId: this.instanceId,
        id: query?.where?.id,
        source: query?.where?.source,
        messageType: query?.where?.messageType,
        ...timestampFilter,
        AND: [
          keyFilters?.id ? { key: { path: ['id'], equals: keyFilters?.id } } : {},
          keyFilters?.fromMe ? { key: { path: ['fromMe'], equals: keyFilters?.fromMe } } : {},
          keyFilters?.remoteJid ? { key: { path: ['remoteJid'], equals: keyFilters?.remoteJid } } : {},
          keyFilters?.participants ? { key: { path: ['participants'], equals: keyFilters?.participants } } : {},
        ],
      },
    });

    if (!query?.offset) {
      query.offset = 50;
    }

    if (!query?.page) {
      query.page = 1;
    }

    const messages = await this.prismaRepository.message.findMany({
      where: {
        instanceId: this.instanceId,
        id: query?.where?.id,
        source: query?.where?.source,
        messageType: query?.where?.messageType,
        ...timestampFilter,
        AND: [
          keyFilters?.id ? { key: { path: ['id'], equals: keyFilters?.id } } : {},
          keyFilters?.fromMe ? { key: { path: ['fromMe'], equals: keyFilters?.fromMe } } : {},
          keyFilters?.remoteJid ? { key: { path: ['remoteJid'], equals: keyFilters?.remoteJid } } : {},
          keyFilters?.participants ? { key: { path: ['participants'], equals: keyFilters?.participants } } : {},
        ],
      },
      orderBy: {
        messageTimestamp: 'desc',
      },
      skip: query.offset * (query?.page === 1 ? 0 : (query?.page as number) - 1),
      take: query.offset,
      select: {
        id: true,
        key: true,
        pushName: true,
        messageType: true,
        message: true,
        messageTimestamp: true,
        instanceId: true,
        source: true,
        contextInfo: true,
        MessageUpdate: {
          select: {
            status: true,
          },
        },
      },
    });

    return {
      messages: {
        total: count,
        pages: Math.ceil(count / query.offset),
        currentPage: query.page,
        records: messages,
      },
    };
  }

  public async fetchStatusMessage(query: any) {
    if (!query?.offset) {
      query.offset = 50;
    }

    if (!query?.page) {
      query.page = 1;
    }

    return await this.prismaRepository.messageUpdate.findMany({
      where: {
        instanceId: this.instanceId,
        remoteJid: query.where?.remoteJid,
        keyId: query.where?.id,
      },
      skip: query.offset * (query?.page === 1 ? 0 : (query?.page as number) - 1),
      take: query.offset,
    });
  }

  public async findChatByRemoteJid(remoteJid: string) {
    if (!remoteJid) return null;
    return await this.prismaRepository.chat.findFirst({
      where: {
        instanceId: this.instanceId,
        remoteJid: remoteJid,
      },
    });
  }

  public async fetchChats(query: any) {
    const remoteJid = query?.where?.remoteJid
      ? query?.where?.remoteJid.includes('@')
        ? query.where?.remoteJid
        : createJid(query.where?.remoteJid)
      : null;

    const where = {
      instanceId: this.instanceId,
    };

    if (remoteJid) {
      where['remoteJid'] = remoteJid;
    }

    const provider = this.configService.get<Database>('DATABASE').PROVIDER;
    const limit = query?.take ? Prisma.sql`LIMIT ${query.take}` : Prisma.sql``;
    const offset = query?.skip ? Prisma.sql`OFFSET ${query.skip}` : Prisma.sql``;

    let results: any[];

    if (provider === 'mysql') {
      // MySQL version
      const timestampFilterMysql =
        query?.where?.messageTimestamp?.gte && query?.where?.messageTimestamp?.lte
          ? Prisma.sql`
          AND Message.messageTimestamp >= ${Math.floor(new Date(query.where.messageTimestamp.gte).getTime() / 1000)}
          AND Message.messageTimestamp <= ${Math.floor(new Date(query.where.messageTimestamp.lte).getTime() / 1000)}`
          : Prisma.sql``;

      results = await this.prismaRepository.$queryRaw`
        SELECT
          Contact.id as contactId,
          JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.remoteJid')) as remoteJid,
          CASE
            WHEN JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.remoteJid')) LIKE '%@g.us' THEN COALESCE(Chat.name, Contact.pushName)
            ELSE COALESCE(Contact.pushName, Message.pushName)
          END as pushName,
          Contact.profilePicUrl,
          COALESCE(
            FROM_UNIXTIME(Message.messageTimestamp),
            Contact.updatedAt
          ) as updatedAt,
          Chat.name as chatName,
          Chat.createdAt as windowStart,
          DATE_ADD(Chat.createdAt, INTERVAL 24 HOUR) as windowExpires,
          Chat.unreadMessages as unreadMessages,
          Chat.archived as archived,
          CASE WHEN DATE_ADD(Chat.createdAt, INTERVAL 24 HOUR) > NOW() THEN 1 ELSE 0 END as windowActive,
          Message.id AS lastMessageId,
          Message.key AS lastMessage_key,
          CASE
            WHEN JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.fromMe')) = 'true' THEN 'Você'
            ELSE Message.pushName
          END AS lastMessagePushName,
          Message.participant AS lastMessageParticipant,
          Message.messageType AS lastMessageMessageType,
          Message.message AS lastMessageMessage,
          Message.contextInfo AS lastMessageContextInfo,
          Message.source AS lastMessageSource,
          Message.messageTimestamp AS lastMessageMessageTimestamp,
          Message.instanceId AS lastMessageInstanceId,
          Message.sessionId AS lastMessageSessionId,
          Message.status AS lastMessageStatus
        FROM Message
        LEFT JOIN Contact ON Contact.remoteJid = JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.remoteJid')) AND Contact.instanceId = Message.instanceId
        LEFT JOIN Chat ON Chat.remoteJid = JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.remoteJid')) AND Chat.instanceId = Message.instanceId
        WHERE Message.instanceId = ${this.instanceId}
        ${remoteJid ? Prisma.sql`AND JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.remoteJid')) = ${remoteJid}` : Prisma.sql``}
        ${timestampFilterMysql}
        AND Message.messageTimestamp = (
          SELECT MAX(m2.messageTimestamp)
          FROM Message m2
          WHERE JSON_UNQUOTE(JSON_EXTRACT(m2.key, '$.remoteJid')) = JSON_UNQUOTE(JSON_EXTRACT(Message.key, '$.remoteJid'))
          AND m2.instanceId = Message.instanceId
        )
        ORDER BY updatedAt DESC
        ${limit}
        ${offset};
      `;
    } else {
      // PostgreSQL version
      const timestampFilter =
        query?.where?.messageTimestamp?.gte && query?.where?.messageTimestamp?.lte
          ? Prisma.sql`
          AND "Message"."messageTimestamp" >= ${Math.floor(new Date(query.where.messageTimestamp.gte).getTime() / 1000)}
          AND "Message"."messageTimestamp" <= ${Math.floor(new Date(query.where.messageTimestamp.lte).getTime() / 1000)}`
          : Prisma.sql``;

      results = await this.prismaRepository.$queryRaw`
        WITH rankedMessages AS (
          SELECT DISTINCT ON ("Message"."key"->>'remoteJid')
            "Contact"."id" as "contactId",
            "Message"."key"->>'remoteJid' as "remoteJid",
            CASE
              WHEN "Message"."key"->>'remoteJid' LIKE '%@g.us' THEN COALESCE("Chat"."name", "Contact"."pushName")
              ELSE COALESCE("Contact"."pushName", "Message"."pushName")
            END as "pushName",
            "Contact"."profilePicUrl",
            COALESCE(
              to_timestamp("Message"."messageTimestamp"::double precision),
              "Contact"."updatedAt"
            ) as "updatedAt",
            "Chat"."name" as "chatName",
            "Chat"."createdAt" as "windowStart",
            "Chat"."createdAt" + INTERVAL '24 hours' as "windowExpires",
            "Chat"."unreadMessages" as "unreadMessages",
            "Chat"."archived" as "archived",
            CASE WHEN "Chat"."createdAt" + INTERVAL '24 hours' > NOW() THEN true ELSE false END as "windowActive",
            "Message"."id" AS "lastMessageId",
            "Message"."key" AS "lastMessage_key",
            CASE
              WHEN "Message"."key"->>'fromMe' = 'true' THEN 'Você'
              ELSE "Message"."pushName"
            END AS "lastMessagePushName",
            "Message"."participant" AS "lastMessageParticipant",
            "Message"."messageType" AS "lastMessageMessageType",
            "Message"."message" AS "lastMessageMessage",
            "Message"."contextInfo" AS "lastMessageContextInfo",
            "Message"."source" AS "lastMessageSource",
            "Message"."messageTimestamp" AS "lastMessageMessageTimestamp",
            "Message"."instanceId" AS "lastMessageInstanceId",
            "Message"."sessionId" AS "lastMessageSessionId",
            "Message"."status" AS "lastMessageStatus"
          FROM "Message"
          LEFT JOIN "Contact" ON "Contact"."remoteJid" = "Message"."key"->>'remoteJid' AND "Contact"."instanceId" = "Message"."instanceId"
          LEFT JOIN "Chat" ON "Chat"."remoteJid" = "Message"."key"->>'remoteJid' AND "Chat"."instanceId" = "Message"."instanceId"
          WHERE "Message"."instanceId" = ${this.instanceId}
          ${remoteJid ? Prisma.sql`AND "Message"."key"->>'remoteJid' = ${remoteJid}` : Prisma.sql``}
          ${timestampFilter}
          ORDER BY "Message"."key"->>'remoteJid', "Message"."messageTimestamp" DESC
        )
        SELECT * FROM rankedMessages
        ORDER BY "updatedAt" DESC NULLS LAST
        ${limit}
        ${offset};
      `;
    }

    if (results && isArray(results) && results.length > 0) {
      const mappedResults = results.map((contact) => {
        const lastMessage = contact.lastMessageId
          ? {
              id: contact.lastMessageId,
              key: contact.lastMessage_key,
              pushName: contact.lastMessagePushName,
              participant: contact.lastMessageParticipant,
              messageType: contact.lastMessageMessageType,
              message: contact.lastMessageMessage,
              contextInfo: contact.lastMessageContextInfo,
              source: contact.lastMessageSource,
              messageTimestamp: contact.lastMessageMessageTimestamp,
              instanceId: contact.lastMessageInstanceId,
              sessionId: contact.lastMessageSessionId,
              status: contact.lastMessageStatus,
            }
          : undefined;

        return {
          id: contact.contactId || null,
          remoteJid: contact.remoteJid,
          pushName: contact.pushName,
          profilePicUrl: contact.profilePicUrl,
          updatedAt: contact.updatedAt,
          windowStart: contact.windowStart,
          windowExpires: contact.windowExpires,
          windowActive: contact.windowActive,
          lastMessage: lastMessage ? this.cleanMessageData(lastMessage) : undefined,
          unreadCount: contact.unreadMessages,
          archived: Boolean(contact.archived),
          chatName: contact.chatName,
          isSaved: !!contact.contactId,
        };
      });

      return await this.mergeAliasedChats(mappedResults);
    }

    return [];
  }

  // The same person can be stored under a phone id and a hidden (@lid) id; the list shows them once.
  private async mergeAliasedChats(items: any[]) {
    const merged: any[] = [];
    const byId = new Map<string, any>();
    const isHidden = (jid: string) => String(jid).endsWith('@lid');
    const people = items.map((item) => item.remoteJid).filter((jid) => /@(lid|s\.whatsapp\.net)$/.test(jid));
    const other = new Map<string, string>();
    // What WhatsApp itself maps, and what any stored message of the chat says.
    await Promise.all(
      people.map(async (jid) => {
        const found = await this.alternateJid(jid);
        if (found) other.set(jid, found);
      }),
    );
    for (const pair of await this.storedAliases(people)) if (!other.has(pair.remoteJid)) other.set(pair.remoteJid, pair.remoteJidAlt);
    for (const item of items) {
      const ids = [item.remoteJid, item.lastMessage?.key?.remoteJidAlt, other.get(item.remoteJid)].filter(Boolean);
      const existing = ids.map((id) => byId.get(id)).find(Boolean);
      if (!existing) {
        merged.push(item);
        ids.forEach((id) => byId.set(id, item));
        continue;
      }
      const newer = new Date(item.updatedAt) > new Date(existing.updatedAt) ? item : existing;
      const preferred = isHidden(existing.remoteJid) && !isHidden(item.remoteJid) ? item : existing;
      Object.assign(existing, {
        remoteJid: preferred.remoteJid,
        updatedAt: newer.updatedAt,
        lastMessage: newer.lastMessage,
        // Archiving from the panel changes the row that is shown, so that row decides.
        archived: preferred.archived,
        unreadCount: (existing.unreadCount || 0) + (item.unreadCount || 0),
        pushName: existing.pushName || item.pushName,
        profilePicUrl: existing.profilePicUrl || item.profilePicUrl,
        chatName: existing.chatName || item.chatName,
        id: existing.id || item.id,
        isSaved: existing.isSaved || item.isSaved,
      });
      ids.forEach((id) => byId.set(id, existing));
    }
    return merged;
  }

  private async storedAliases(jids: string[]): Promise<{ remoteJid: string; remoteJidAlt: string }[]> {
    if (!jids.length) return [];
    const list = Prisma.join(jids);
    if (this.configService.get<Database>('DATABASE').PROVIDER === 'mysql') {
      const field = (name: string) => Prisma.raw(`JSON_UNQUOTE(JSON_EXTRACT(\`key\`, '$.${name}'))`);
      return await this.prismaRepository.$queryRaw<{ remoteJid: string; remoteJidAlt: string }[]>`
        SELECT DISTINCT ${field('remoteJid')} AS remoteJid, ${field('remoteJidAlt')} AS remoteJidAlt
        FROM Message WHERE instanceId = ${this.instanceId}
        AND ${field('remoteJid')} IN (${list}) AND ${field('remoteJidAlt')} IS NOT NULL`;
    }
    return await this.prismaRepository.$queryRaw<{ remoteJid: string; remoteJidAlt: string }[]>`
      SELECT DISTINCT "key"->>'remoteJid' AS "remoteJid", "key"->>'remoteJidAlt' AS "remoteJidAlt"
      FROM "Message" WHERE "instanceId" = ${this.instanceId}
      AND "key"->>'remoteJid' IN (${list}) AND "key"->>'remoteJidAlt' IS NOT NULL`;
  }

  // Who is behind each id: the best known name and the phone number, also for hidden (@lid) ids.
  public async resolveContacts(jids: string[]) {
    const ids = [...new Set(jids)];
    const aliases = new Map(ids.map((jid) => [jid, new Set([jid])]));
    for (const jid of ids) {
      const other = await this.alternateJid(jid);
      if (other) aliases.get(jid).add(other);
    }
    const known = [...new Set([...aliases.values()].flatMap((set) => [...set]))];
    const seen = await this.messageSenders(known);
    // Messages also tell which hidden id belongs to which phone.
    for (const row of seen) {
      for (const pair of [
        [row.participant, row.participantAlt],
        [row.remoteJid, row.remoteJidAlt],
      ]) {
        const [first, second] = pair;
        if (!first || !second || first.endsWith('@g.us')) continue;
        for (const set of aliases.values()) if (set.has(first) || set.has(second)) set.add(first).add(second);
      }
    }
    const all = [...new Set([...aliases.values()].flatMap((set) => [...set]))];
    const where = { instanceId: this.instanceId, remoteJid: { in: all } };
    const [contacts, chats] = await Promise.all([
      this.prismaRepository.contact.findMany({ where, select: { remoteJid: true, pushName: true } }),
      this.prismaRepository.chat.findMany({ where, select: { remoteJid: true, name: true } }),
    ]);
    const usable = (name: string) => !!name && name !== 'Você' && !/^[+\d\s().-]+$/.test(name);
    return ids.map((jid) => {
      const set = aliases.get(jid);
      const sent = seen.find((row) => {
        if (row.fromMe === 'true' || !usable(row.pushName)) return false;
        const sender = row.participant ? [row.participant, row.participantAlt] : [row.remoteJid, row.remoteJidAlt];
        return sender.some((id) => id && set.has(id));
      });
      const name =
        contacts.find((c) => set.has(c.remoteJid) && usable(c.pushName))?.pushName ??
        chats.find((c) => set.has(c.remoteJid) && usable(c.name))?.name ??
        sent?.pushName ??
        null;
      const phone = [...set].find((id) => id.endsWith('@s.whatsapp.net'))?.split(/[:@]/)[0] ?? null;
      return { jid, name, phone };
    });
  }

  // Overridden by channels that keep a map between phone numbers and hidden ids.
  public async alternateJid(_jid: string): Promise<string | null> {
    return null;
  }

  private async messageSenders(jids: string[]) {
    if (!jids.length) return [];
    type Sender = {
      pushName: string;
      fromMe: string;
      remoteJid: string;
      remoteJidAlt: string;
      participant: string;
      participantAlt: string;
    };
    const list = Prisma.join(jids);
    if (this.configService.get<Database>('DATABASE').PROVIDER === 'mysql') {
      const field = (name: string) => Prisma.raw(`JSON_UNQUOTE(JSON_EXTRACT(\`key\`, '$.${name}'))`);
      return await this.prismaRepository.$queryRaw<Sender[]>`
        SELECT pushName, ${field('fromMe')} AS fromMe, ${field('remoteJid')} AS remoteJid, ${field('remoteJidAlt')} AS remoteJidAlt,
          ${field('participant')} AS participant, ${field('participantAlt')} AS participantAlt
        FROM Message WHERE instanceId = ${this.instanceId}
        AND (${field('participant')} IN (${list}) OR ${field('participantAlt')} IN (${list}) OR ${field('remoteJid')} IN (${list}) OR ${field('remoteJidAlt')} IN (${list}))
        ORDER BY messageTimestamp DESC LIMIT 5000`;
    }
    return await this.prismaRepository.$queryRaw<Sender[]>`
      SELECT "pushName", "key"->>'fromMe' AS "fromMe", "key"->>'remoteJid' AS "remoteJid", "key"->>'remoteJidAlt' AS "remoteJidAlt",
        "key"->>'participant' AS "participant", "key"->>'participantAlt' AS "participantAlt"
      FROM "Message" WHERE "instanceId" = ${this.instanceId}
      AND ("key"->>'participant' IN (${list}) OR "key"->>'participantAlt' IN (${list}) OR "key"->>'remoteJid' IN (${list}) OR "key"->>'remoteJidAlt' IN (${list}))
      ORDER BY "messageTimestamp" DESC LIMIT 5000`;
  }

  // Finds messages by text (case-insensitive) and/or by a time window, newest first.
  public async searchMessages(query: SearchMessagesDto) {
    const jid = query.remoteJid ? createJid(query.remoteJid) : null;
    const text = (query.text || '').trim();
    const pattern = '%' + text.replace(/[\\%_]/g, (c) => '\\' + c) + '%';
    const take = Math.min(Math.max(Number(query.limit) || 50, 1), 100);
    const skip = (Math.max(Number(query.page) || 1, 1) - 1) * take;
    const from = Number.isInteger(query.from) ? query.from : null;
    const to = Number.isInteger(query.to) ? query.to : null;
    if (this.configService.get<Database>('DATABASE').PROVIDER === 'mysql') {
      const field = (path: string) => Prisma.raw(`JSON_UNQUOTE(JSON_EXTRACT(message, '$.${path}'))`);
      const body = Prisma.sql`COALESCE(${field('conversation')}, ${field('extendedTextMessage.text')}, ${field('imageMessage.caption')}, ${field('videoMessage.caption')}, ${field('documentMessage.caption')}, ${field('documentMessage.fileName')}, ${field('documentWithCaptionMessage.message.documentMessage.caption')}, '')`;
      return await this.prismaRepository.$queryRaw`
        SELECT id, \`key\`, pushName, messageType, message, messageTimestamp, contextInfo FROM Message
        WHERE instanceId = ${this.instanceId}
        ${jid ? Prisma.sql`AND (JSON_UNQUOTE(JSON_EXTRACT(\`key\`, '$.remoteJid')) = ${jid} OR JSON_UNQUOTE(JSON_EXTRACT(\`key\`, '$.remoteJidAlt')) = ${jid})` : Prisma.empty}
        ${text ? Prisma.sql`AND ${body} LIKE ${pattern}` : Prisma.empty}
        ${from !== null ? Prisma.sql`AND messageTimestamp >= ${from}` : Prisma.empty}
        ${to !== null ? Prisma.sql`AND messageTimestamp <= ${to}` : Prisma.empty}
        AND messageType NOT IN ('reactionMessage', 'protocolMessage')
        ORDER BY messageTimestamp DESC LIMIT ${take} OFFSET ${skip}`;
    }
    const body = Prisma.sql`COALESCE("message"->>'conversation', "message"->'extendedTextMessage'->>'text', "message"->'imageMessage'->>'caption', "message"->'videoMessage'->>'caption', "message"->'documentMessage'->>'caption', "message"->'documentMessage'->>'fileName', "message"->'documentWithCaptionMessage'->'message'->'documentMessage'->>'caption', '')`;
    return await this.prismaRepository.$queryRaw`
      SELECT "id", "key", "pushName", "messageType", "message", "messageTimestamp", "contextInfo" FROM "Message"
      WHERE "instanceId" = ${this.instanceId}
      ${jid ? Prisma.sql`AND ("key"->>'remoteJid' = ${jid} OR "key"->>'remoteJidAlt' = ${jid})` : Prisma.empty}
      ${text ? Prisma.sql`AND ${body} ILIKE ${pattern}` : Prisma.empty}
      ${from !== null ? Prisma.sql`AND "messageTimestamp" >= ${from}` : Prisma.empty}
      ${to !== null ? Prisma.sql`AND "messageTimestamp" <= ${to}` : Prisma.empty}
      AND "messageType" NOT IN ('reactionMessage', 'protocolMessage')
      ORDER BY "messageTimestamp" DESC LIMIT ${take} OFFSET ${skip}`;
  }

  public async setChatArchived(remoteJid: string, archived: boolean) {
    await this.prismaRepository.chat.upsert({
      where: { instanceId_remoteJid: { instanceId: this.instanceId, remoteJid } },
      update: { archived },
      create: { instanceId: this.instanceId, remoteJid, archived },
    });
  }

  public async setChatUnread(remoteJid: string) {
    await this.prismaRepository.chat.upsert({
      where: { instanceId_remoteJid: { instanceId: this.instanceId, remoteJid } },
      update: { unreadMessages: 1 },
      create: { instanceId: this.instanceId, remoteJid, unreadMessages: 1 },
    });
  }

  // Removes a conversation from this server: its messages (status and media rows cascade) and the chat itself.
  public async deleteChatData(remoteJid: string) {
    const { count } = await this.prismaRepository.message.deleteMany({
      where: {
        instanceId: this.instanceId,
        OR: [
          { key: { path: ['remoteJid'], equals: remoteJid } },
          { key: { path: ['remoteJidAlt'], equals: remoteJid } },
        ],
      },
    });
    await this.prismaRepository.chat.deleteMany({ where: { instanceId: this.instanceId, remoteJid } });
    return count;
  }

  public hasValidMediaContent(message: any): boolean {
    if (!message?.message) return false;

    const msg = message.message;

    // Se só tem messageContextInfo, não é mídia válida
    if (Object.keys(msg).length === 1 && Object.prototype.hasOwnProperty.call(msg, 'messageContextInfo')) {
      return false;
    }

    // Verifica se tem pelo menos um tipo de mídia válido
    const mediaTypes = [
      'imageMessage',
      'videoMessage',
      'stickerMessage',
      'documentMessage',
      'documentWithCaptionMessage',
      'ptvMessage',
      'audioMessage',
    ];

    return mediaTypes.some((type) => msg[type] && Object.keys(msg[type]).length > 0);
  }
}
