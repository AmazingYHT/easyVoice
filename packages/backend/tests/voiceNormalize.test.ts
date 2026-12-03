import { normalizeVoiceId } from '../src/channels/voices'

describe('normalizeVoiceId', () => {
  it('keeps custom voice ids for OpenAI-compatible channels', () => {
    expect(normalizeVoiceId('openai', '  vendor-voice-zh  ')).toBe('vendor-voice-zh')
  })

  it('falls back to the provider default when the value is empty', () => {
    expect(normalizeVoiceId('openai', '   ')).toBe('alloy')
  })

  it('only accepts curated ids for MiMo', () => {
    expect(normalizeVoiceId('mimo', 'vendor-voice')).toBe('冰糖')
    expect(normalizeVoiceId('mimo', '茉莉')).toBe('茉莉')
  })
})
