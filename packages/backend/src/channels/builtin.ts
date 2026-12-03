import { getEasyVoiceConfig, repointEasyVoiceChannel } from './easyvoice'
import { promoteMimoToBuiltin } from './store'

/**
 * One-time startup migration: a custom MiMo channel becomes the built-in one,
 * and a saved default pointing at it follows the key change.
 */
export function migrateBuiltinChannels(): void {
  const preferred = getEasyVoiceConfig().channelKey
  const moved = promoteMimoToBuiltin(preferred)
  if (moved) repointEasyVoiceChannel(moved.from, moved.to)
}
