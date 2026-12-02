import { Request, Response } from 'express'
import path from 'path'
import fs from 'fs/promises'
import { AUDIO_DIR, STATIC_DOMAIN } from '../config'
import {
  GOOGLE_CHANNEL_KEY,
  createChannel,
  deleteChannel,
  getStoredChannel,
  listStoredChannels,
  resolveChannelApiKey,
  saveBuiltinGoogle,
  toPublicChannel,
  updateChannel,
} from '../channels/store'
import { channelMaxChars, synthesizeChannel, synthesizeStored } from '../channels/synthesize'
import { splitText } from '../channels/text'
import {
  normalizeProvider,
  providerBaseUrl,
  providerDefaultVoice,
  providerModel,
  providerVoices,
} from '../channels/voices'
import { assertSafeOpenaiBaseUrlResolved, policyFromEnv } from '../utils/ssrf'
import { ensureDir } from '../utils'
import type { ChannelInput, ChannelProvider, StoredChannel } from '../channels/types'

function builtinChannels() {
  const google = getStoredChannel(GOOGLE_CHANNEL_KEY)
  return [
    {
      key: 'easyvoice',
      name: 'EasyVoice（预设语音）',
      provider: 'edge',
      supportsNovel: true,
    },
    {
      key: GOOGLE_CHANNEL_KEY,
      name: 'Google Cloud TTS',
      provider: 'google',
      supportsNovel: google?.supportsNovel ?? true,
      configured: !!google,
      enabled: google?.enabled ?? false,
    },
  ]
}

function ok(res: Response, data: unknown): void {
  res.json({ success: true, code: 200, data })
}

function fail(res: Response, err: unknown, status = 400): void {
  const message = err instanceof Error ? err.message : String(err)
  res.status(status).json({ success: false, code: status, message })
}

function channelInput(body: Record<string, unknown>): ChannelInput {
  return {
    name: typeof body.name === 'string' ? body.name : undefined,
    provider: typeof body.provider === 'string' ? body.provider : undefined,
    apiKey: typeof body.apiKey === 'string' ? body.apiKey : undefined,
    baseUrl: typeof body.baseUrl === 'string' ? body.baseUrl : undefined,
    model: typeof body.model === 'string' ? body.model : undefined,
    defaultVoice: typeof body.defaultVoice === 'string' ? body.defaultVoice : undefined,
    instruction: typeof body.instruction === 'string' ? body.instruction : undefined,
    supportsNovel: typeof body.supportsNovel === 'boolean' ? body.supportsNovel : undefined,
    enabled: typeof body.enabled === 'boolean' ? body.enabled : undefined,
  }
}

async function assertChannelBaseUrl(baseUrl?: string): Promise<void> {
  const value = (baseUrl || '').trim()
  if (!value) return
  await assertSafeOpenaiBaseUrlResolved(value, policyFromEnv())
}

export function listChannelsHandler(_req: Request, res: Response): void {
  ok(res, {
    builtin: builtinChannels(),
    channels: listStoredChannels().map(toPublicChannel),
  })
}

export async function createChannelHandler(req: Request, res: Response): Promise<void> {
  try {
    const input = channelInput(req.body || {})
    await assertChannelBaseUrl(input.baseUrl)
    ok(res, toPublicChannel(createChannel(input)))
  } catch (err) {
    fail(res, err)
  }
}

export async function updateChannelHandler(req: Request, res: Response): Promise<void> {
  try {
    const input = channelInput(req.body || {})
    await assertChannelBaseUrl(input.baseUrl)
    const key = String(req.params.key)
    const saved = key === GOOGLE_CHANNEL_KEY ? saveBuiltinGoogle(input) : updateChannel(key, input)
    ok(res, toPublicChannel(saved))
  } catch (err) {
    fail(res, err)
  }
}

export function deleteChannelHandler(req: Request, res: Response): void {
  try {
    if (!deleteChannel(String(req.params.key))) throw new Error('渠道不存在')
    ok(res, { deleted: true })
  } catch (err) {
    fail(res, err, (err as Error).message === '渠道不存在' ? 404 : 400)
  }
}

function generateFileId(text: string): string {
  const safe = text.replace(/[/\\?%*:|"<>\r\n\s#]/g, '-').slice(0, 10)
  return `channel-${safe || 'audio'}-${Date.now()}.mp3`
}

function testVoice(provider: ChannelProvider, voice?: string): string {
  const voices = providerVoices(provider)
  return voice && voices.some((item) => item.id === voice) ? voice : providerDefaultVoice(provider)
}

/**
 * Test unsaved form values or a stored channel (key only).
 * Uses the stored API key when the request omits one.
 */
export async function testChannelHandler(req: Request, res: Response): Promise<void> {
  try {
    const body = req.body || {}
    const input = channelInput(body)
    const key = typeof body.key === 'string' ? body.key : ''
    const stored = key ? getStoredChannel(key) : undefined
    const provider = stored?.provider || normalizeProvider(input.provider)
    if (!provider) throw new Error('不支持的渠道类型')

    const apiKey = (input.apiKey || '').trim() || (stored ? resolveChannelApiKey(stored) : '')
    if (!apiKey) throw new Error('请填写 API Key')

    const channel: StoredChannel = {
      key: stored?.key || 'test',
      name: stored?.name || 'test',
      provider,
      baseUrl: (input.baseUrl || '').trim() || stored?.baseUrl || providerBaseUrl(provider),
      model: (input.model || '').trim() || stored?.model || providerModel(provider),
      defaultVoice: testVoice(provider, input.defaultVoice || stored?.defaultVoice),
      instruction: (input.instruction ?? stored?.instruction ?? '').trim(),
      supportsNovel: stored?.supportsNovel ?? true,
      enabled: true,
      apiKeyEnc: '',
      createdAt: stored?.createdAt || new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    await assertChannelBaseUrl(channel.baseUrl)
    const { buffer } = await synthesizeStored(channel, apiKey, {
      text: '你好，这是一段渠道测试语音。',
      voice: channel.defaultVoice,
      instruction: channel.instruction,
    })
    ok(res, { size: buffer.length })
  } catch (err) {
    fail(res, err)
  }
}

export async function synthesizeChannelHandler(req: Request, res: Response): Promise<void> {  const key = String(req.params.key)
  try {
    const body = req.body || {}
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) throw new Error('合成文本为空')
    if (text.length > 20000) throw new Error('单次合成文本过长')

    const channel = getStoredChannel(key)
    if (!channel) throw new Error('渠道不存在')
    const chunks = splitText(text, channelMaxChars(channel))
    if (!chunks.length) throw new Error('合成文本为空')

    const buffers: Buffer[] = []
    for (const chunk of chunks) {
      const result = await synthesizeChannel(key, {
        text: chunk,
        voice: body.voice,
        instruction: body.instruction,
        mode: body.mode,
        referenceAudio: body.referenceAudio,
        referenceMimeType: body.referenceMimeType,
        voiceDescription: body.voiceDescription,
      })
      buffers.push(result.buffer)
    }
    const buffer = Buffer.concat(buffers)
    const filename = generateFileId(text)
    await ensureDir(AUDIO_DIR)
    await fs.writeFile(path.join(AUDIO_DIR, filename), buffer)
    ok(res, {
      audio: `${STATIC_DOMAIN}/${filename}`,
      file: filename,
      size: buffer.length,
    })
  } catch (err) {
    fail(res, err)
  }
}
