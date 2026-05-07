import { Request, Response, NextFunction } from 'express'
import path from 'path'
import fs from 'fs/promises'
import { ttsPluginManager } from '../tts/pluginManager'
import { MiMoTtsEngine } from '../tts/engines/mimoTts'
import { MiMoCloneTtsEngine } from '../tts/engines/mimoCloneTts'
import { MiMoDesignTtsEngine } from '../tts/engines/mimoDesignTts'
import { AUDIO_DIR, STATIC_DOMAIN, MIMO_TTS_MODEL, MIMO_CLONE_MODEL, MIMO_DESIGN_MODEL } from '../config'
import { logger } from '../utils/logger'
import { ensureDir } from '../utils'

function getEngine(name: string) {
  const engine = ttsPluginManager.getEngine(name)
  if (!engine) {
    throw new Error(`Engine "${name}" not found. Ensure REGISTER_MIMO_TTS=true and MIMO_API_KEY is set.`)
  }
  return engine
}

function generateFileId(prefix: string, text: string, format: string) {
  const safe = text.replace(/[/\\?%*:|"<>\r\n\s#]/g, '-').slice(0, 10)
  const ext = format === 'pcm16' ? 'pcm' : format || 'wav'
  return `${prefix}-${safe}-${Date.now()}.${ext}`
}

function extractDynamicCredentials(req: Request) {
  const apiKey = (req.headers['x-mimo-api-key'] as string) || undefined
  const baseUrl = (req.headers['x-mimo-base-url'] as string) || undefined
  return { apiKey, baseUrl }
}

export async function mimoGenerate(req: Request, res: Response, next: NextFunction) {
  try {
    const { text, voice, format, instruction, model } = req.body
    if (!text || text.length < 2) {
      res.status(400).json({ code: 400, success: false, message: '文本最少 2 个字符' })
      return
    }

    const dynamicCreds = extractDynamicCredentials(req)
    const engine = getEngine('mimo-tts') as MiMoTtsEngine
    const buffer = await engine.synthesize(text, {
      voice: voice || '冰糖',
      format: format || 'wav',
      instruction: instruction || '',
      model: model || undefined,
      ...dynamicCreds,
    })

    const filename = generateFileId('mimo', text, format || 'wav')
    const outputPath = path.join(AUDIO_DIR, filename)
    await ensureDir(AUDIO_DIR)
    await fs.writeFile(outputPath, buffer)

    res.json({
      code: 200,
      success: true,
      data: {
        audio: `${STATIC_DOMAIN}/${filename}`,
        file: filename,
        size: buffer.length,
      },
    })
  } catch (error) {
    next(error)
  }
}

export async function mimoClone(req: Request, res: Response, next: NextFunction) {
  try {
    const { text, format, instruction, referenceAudio, referenceMimeType, model } = req.body
    if (!text || text.length < 2) {
      res.status(400).json({ code: 400, success: false, message: '文本最少 2 个字符' })
      return
    }
    if (!referenceAudio) {
      res.status(400).json({ code: 400, success: false, message: '请上传参考音频' })
      return
    }

    const dynamicCreds = extractDynamicCredentials(req)
    const engine = getEngine('mimo-clone-tts') as MiMoCloneTtsEngine
    const buffer = await engine.synthesize(text, {
      format: format || 'wav',
      referenceAudioBase64: referenceAudio,
      referenceMimeType: referenceMimeType || 'audio/mpeg',
      instruction: instruction || '',
      model: model || undefined,
      ...dynamicCreds,
    })

    const filename = generateFileId('mimo-clone', text, format || 'wav')
    const outputPath = path.join(AUDIO_DIR, filename)
    await ensureDir(AUDIO_DIR)
    await fs.writeFile(outputPath, buffer)

    res.json({
      code: 200,
      success: true,
      data: {
        audio: `${STATIC_DOMAIN}/${filename}`,
        file: filename,
        size: buffer.length,
      },
    })
  } catch (error) {
    next(error)
  }
}

export async function mimoDesign(req: Request, res: Response, next: NextFunction) {
  try {
    const { text, format, voiceDescription, instruction, model } = req.body
    if (!text || text.length < 2) {
      res.status(400).json({ code: 400, success: false, message: '文本最少 2 个字符' })
      return
    }
    const desc = voiceDescription || instruction
    if (!desc) {
      res.status(400).json({ code: 400, success: false, message: '请提供声音描述' })
      return
    }

    const dynamicCreds = extractDynamicCredentials(req)
    const engine = getEngine('mimo-design-tts') as MiMoDesignTtsEngine
    const buffer = await engine.synthesize(text, {
      format: format || 'wav',
      voiceDescription: desc,
      model: model || undefined,
      ...dynamicCreds,
    })

    const filename = generateFileId('mimo-design', text, format || 'wav')
    const outputPath = path.join(AUDIO_DIR, filename)
    await ensureDir(AUDIO_DIR)
    await fs.writeFile(outputPath, buffer)

    res.json({
      code: 200,
      success: true,
      data: {
        audio: `${STATIC_DOMAIN}/${filename}`,
        file: filename,
        size: buffer.length,
      },
    })
  } catch (error) {
    next(error)
  }
}

export async function mimoCloneStream(req: Request, res: Response, next: NextFunction) {
  try {
    const { text, format, instruction, referenceAudio, referenceMimeType, model } = req.body
    if (!text || text.length < 2) {
      res.status(400).json({ code: 400, success: false, message: '文本最少 2 个字符' })
      return
    }
    if (!referenceAudio) {
      res.status(400).json({ code: 400, success: false, message: '请上传参考音频' })
      return
    }

    const dynamicCreds = extractDynamicCredentials(req)
    const engine = getEngine('mimo-clone-tts') as MiMoCloneTtsEngine
    const stream = await engine.synthesizeStream(text, {
      format: format || 'wav',
      referenceAudioBase64: referenceAudio,
      referenceMimeType: referenceMimeType || 'audio/mpeg',
      instruction: instruction || '',
      model: model || undefined,
      ...dynamicCreds,
    })

    const mimeMap: Record<string, string> = {
      wav: 'audio/wav',
      mp3: 'audio/mpeg',
      pcm16: 'audio/pcm',
    }
    res.setHeader('Content-Type', mimeMap[format || 'wav'] || 'audio/wav')
    res.setHeader('Transfer-Encoding', 'chunked')
    res.setHeader('x-generate-tts-type', 'audio/stream')
    res.setHeader('Access-Control-Expose-Headers', 'x-generate-tts-type')

    stream.pipe(res)
  } catch (error) {
    next(error)
  }
}

export async function mimoDesignStream(req: Request, res: Response, next: NextFunction) {
  try {
    const { text, format, voiceDescription, instruction, model } = req.body
    if (!text || text.length < 2) {
      res.status(400).json({ code: 400, success: false, message: '文本最少 2 个字符' })
      return
    }
    const desc = voiceDescription || instruction
    if (!desc) {
      res.status(400).json({ code: 400, success: false, message: '请提供声音描述' })
      return
    }

    const dynamicCreds = extractDynamicCredentials(req)
    const engine = getEngine('mimo-design-tts') as MiMoDesignTtsEngine
    const stream = await engine.synthesizeStream(text, {
      format: format || 'wav',
      voiceDescription: desc,
      model: model || undefined,
      ...dynamicCreds,
    })

    const mimeMap: Record<string, string> = {
      wav: 'audio/wav',
      mp3: 'audio/mpeg',
      pcm16: 'audio/pcm',
    }
    res.setHeader('Content-Type', mimeMap[format || 'wav'] || 'audio/wav')
    res.setHeader('Transfer-Encoding', 'chunked')
    res.setHeader('x-generate-tts-type', 'audio/stream')
    res.setHeader('Access-Control-Expose-Headers', 'x-generate-tts-type')

    stream.pipe(res)
  } catch (error) {
    next(error)
  }
}

export async function mimoStatus(req: Request, res: Response) {
  const engines = ttsPluginManager.getAllEngines()
  const mimoEngines = engines
    .filter((e) => e.name.startsWith('mimo'))
    .map((e) => ({
      name: e.name,
      voices: e.getVoiceOptions?.() || [],
    }))

  res.json({
    code: 200,
    success: true,
    data: {
      registered: mimoEngines.length > 0,
      engines: mimoEngines,
    },
  })
}

export async function mimoVoices(req: Request, res: Response) {
  res.json({
    code: 200,
    success: true,
    data: [
      { name: '冰糖', gender: 'Female', desc: '温柔甜美' },
      { name: '茉莉', gender: 'Female', desc: '清新自然' },
      { name: '苏打', gender: 'Female', desc: '活泼明快' },
      { name: '白桦', gender: 'Male', desc: '沉稳磁性' },
      { name: 'Mia', gender: 'Female', desc: 'English female' },
      { name: 'Chloe', gender: 'Female', desc: 'English female' },
      { name: 'Milo', gender: 'Male', desc: 'English male' },
      { name: 'Dean', gender: 'Male', desc: 'English male' },
    ],
  })
}

export async function mimoModels(_req: Request, res: Response) {
  res.json({
    code: 200,
    success: true,
    data: {
      tts: [
        { id: 'mimo-v2.5-tts', name: 'MiMo v2.5 TTS', desc: '标准语音合成', default: MIMO_TTS_MODEL === 'mimo-v2.5-tts' },
      ],
      clone: [
        { id: 'mimo-v2.5-tts-voiceclone', name: 'MiMo v2.5 Voice Clone', desc: '声音克隆', default: MIMO_CLONE_MODEL === 'mimo-v2.5-tts-voiceclone' },
      ],
      design: [
        { id: 'mimo-v2.5-tts-voicedesign', name: 'MiMo v2.5 Voice Design', desc: '声音设计', default: MIMO_DESIGN_MODEL === 'mimo-v2.5-tts-voicedesign' },
      ],
      defaults: {
        tts: MIMO_TTS_MODEL,
        clone: MIMO_CLONE_MODEL,
        design: MIMO_DESIGN_MODEL,
      },
    },
  })
}
