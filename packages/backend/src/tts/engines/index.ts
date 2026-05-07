import { ttsPluginManager } from '../pluginManager'
import { EdgeTtsEngine } from './edgeTts'
import { OpenAITtsEngine } from './openaiTts'
import { KokoroTtsEngine } from './kokoroTts'
import { MiMoTtsEngine } from './mimoTts'
import { MiMoCloneTtsEngine } from './mimoCloneTts'
import { MiMoDesignTtsEngine } from './mimoDesignTts'
import { REGISTER_KOKORO, REGISTER_OPENAI_TTS, TTS_KOKORO_URL, REGISTER_MIMO_TTS } from '../../config'

export function registerEngines() {
  ttsPluginManager.registerEngine(new EdgeTtsEngine())
  if (REGISTER_OPENAI_TTS) {
    ttsPluginManager.registerEngine(new OpenAITtsEngine(process.env.OPENAI_API_KEY!))
  }
  if (REGISTER_KOKORO) {
    ttsPluginManager.registerEngine(new KokoroTtsEngine(TTS_KOKORO_URL))
  }
  if (REGISTER_MIMO_TTS) {
    try {
      ttsPluginManager.registerEngine(new MiMoTtsEngine())
      ttsPluginManager.registerEngine(new MiMoCloneTtsEngine())
      ttsPluginManager.registerEngine(new MiMoDesignTtsEngine())
    } catch (error) {
      console.error('Failed to register MiMo TTS engines:', error)
    }
  }
}
